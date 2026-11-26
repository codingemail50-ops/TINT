-- ─────────────────────────────────────────────────────────────────────────
-- Leaderboard numbers worked out in ONE place: the server
-- ─────────────────────────────────────────────────────────────────────────
-- Run this whole file once in the Supabase SQL Editor (choose "Run without
-- RLS" if asked, it creates no tables). It is idempotent and safe to run
-- before the app update ships: the leaderboard view and both functions keep
-- exactly the same columns, so the build testers already have keeps working.
--
-- What it fixes
--   1. 7 Day Lock In credit (12 h a day while a Lock In runs) is now worked
--      out here from the challenge tables. Before, it only reached the
--      leaderboard when the owner's phone ran and synced, so a person who had
--      not opened the app for hours showed less time to everyone else than on
--      their own phone (61 h vs 58 h).
--      Credit entries that older app versions already put inside focus_log
--      (session ids starting "lockin-") are ignored here, so nothing is
--      counted twice.
--   2. "Today" and "this week" use the person's own time zone (a new column
--      user_data.tz, sent by the app) instead of the database's UTC date.
--      Until a person's app has sent it, Asia/Kolkata is assumed.
--
-- Credit rule (same as the app, see src/utils/lockInCredit.ts): 0.5 minute per
-- minute from the Lock In's start until it ends or the person quits, split by
-- the person's own calendar days. Only for a regular TINT account: one that has
-- picked an exam or has any focus log. A Lock-In-only account gets no credit
-- (it is not a leaderboard player yet).

-- ── 1. the person's time zone ───────────────────────────────────────────
alter table public.user_data add column if not exists tz text;

-- An unknown or oversized zone name is stored as NULL (-> default), because a
-- bad name would otherwise make "at time zone" throw and break the whole
-- leaderboard for everyone.
create or replace function public.user_data_check_tz()
returns trigger
language plpgsql
as $$
begin
  if new.tz is not null
     and (char_length(new.tz) > 64
          or not exists (select 1 from pg_timezone_names where name = new.tz)) then
    new.tz := null;
  end if;
  return new;
end;
$$;

drop trigger if exists user_data_check_tz on public.user_data;
create trigger user_data_check_tz
  before insert or update of tz on public.user_data
  for each row execute function public.user_data_check_tz();

-- ── 2. Lock In credit, per calendar day in the person's time zone ───────
-- security definer: it reads challenge tables that row-level security hides
-- from other players, and the leaderboard must show everyone's total.
create or replace function public.lockin_credit_by_day(p_uid uuid, p_tz text)
returns table (day date, mins double precision)
language sql
stable
security definer
set search_path = public
as $$
  select d.day,
         (greatest(0, extract(epoch from (least(b.bound, ds.day_end) - greatest(c.start_at, ds.day_start))) / 60.0)
           * 0.5)::double precision
  from public.challenge_members m
  join public.challenges c on c.id = m.challenge_id
  cross join lateral (
    select least(now(), c.start_at + make_interval(days => c.days), coalesce(m.quit_at, 'infinity'::timestamptz)) as bound
  ) b
  cross join lateral generate_series(
    (c.start_at at time zone p_tz)::date, (b.bound at time zone p_tz)::date, interval '1 day'
  ) g(gd)
  cross join lateral (select g.gd::date as day) d
  cross join lateral (
    select (d.day::timestamp at time zone p_tz) as day_start,
           ((d.day + 1)::timestamp at time zone p_tz) as day_end
  ) ds
  where m.user_id = p_uid
    and c.start_at is not null
    and b.bound > c.start_at;
$$;

-- ── 3. the one function every leaderboard number comes from ─────────────
-- Same defensive parsing as focus_stats_from_log (a malformed entry counts 0 or
-- is left out of today/week, but never throws), plus the credit above.
create or replace function public.focus_stats_for_user(
  p_uid uuid, p_log jsonb, p_tz text, p_regular boolean
)
returns table (today_mins double precision, week_mins double precision, alltime_mins double precision)
language sql
stable
security definer
set search_path = public
as $$
  with z as (select coalesce(p_tz, 'Asia/Kolkata') as tz),
  t as (select (now() at time zone (select tz from z))::date as today),
  entries as (
    select
      case when jsonb_typeof(e->'mins') = 'number' then (e->>'mins')::double precision else 0 end as mins,
      case
        when (e->>'date') ~ '^[A-Za-z]{3} [A-Za-z]{3} \d{2} \d{4}$'
          and upper(substring(e->>'date' from 1 for 3)) in ('SUN','MON','TUE','WED','THU','FRI','SAT')
          and upper(substring(e->>'date' from 5 for 3)) in
            ('JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC')
        then to_date(e->>'date', 'Dy Mon DD YYYY')
        else null
      end as day
    from jsonb_array_elements(case when jsonb_typeof(p_log) = 'array' then p_log else '[]'::jsonb end) e
    where coalesce(e->>'sessionId', '') not like 'lockin-%'
    union all
    select c.mins, c.day
    from public.lockin_credit_by_day(p_uid, (select tz from z)) c
    where coalesce(p_regular, false)
  )
  select
    coalesce(sum(case when e.day = t.today then e.mins else 0 end), 0)::double precision,
    coalesce(sum(case when e.day >= t.today - 6 then e.mins else 0 end), 0)::double precision,
    coalesce(sum(e.mins), 0)::double precision
  from entries e cross join t;
$$;

-- ── 4. leaderboard_view, friends_leaderboard, find_user_by_email ────────
-- Same columns as before (see 20261009_leaderboard_no_tasks.sql), only the
-- three focus numbers now come from focus_stats_for_user.
drop view if exists public.leaderboard_view;

create view public.leaderboard_view as
select u.id, u.name, u.avatar, u.exams, u.streak, public.public_history(u.history) as history,
       u.total_tasks_completed,
       fs.today_mins as focus_today_mins,
       fs.week_mins as focus_week_mins,
       fs.alltime_mins as focus_alltime_mins
from public.user_data u
cross join lateral public.focus_stats_for_user(
  u.id, u.focus_log, u.tz,
  coalesce(cardinality(u.exams), 0) > 0
    or (jsonb_typeof(u.focus_log) = 'array' and jsonb_array_length(u.focus_log) > 0)
) fs;

create or replace function public.friends_leaderboard()
returns table (
  id uuid, name text, avatar text, exams text[], streak int, history jsonb, total_tasks_completed int,
  focus_today_mins double precision, focus_week_mins double precision, focus_alltime_mins double precision
)
language sql
security definer
set search_path = public
as $$
  select u.id, u.name, u.avatar, u.exams, u.streak, public.public_history(u.history), u.total_tasks_completed,
         fs.today_mins, fs.week_mins, fs.alltime_mins
  from public.user_data u
  join public.friendships f on f.friend_id = u.id
  cross join lateral public.focus_stats_for_user(
    u.id, u.focus_log, u.tz,
    coalesce(cardinality(u.exams), 0) > 0
      or (jsonb_typeof(u.focus_log) = 'array' and jsonb_array_length(u.focus_log) > 0)
  ) fs
  where f.user_id = auth.uid();
$$;

create or replace function public.find_user_by_email(p_email text)
returns table (
  id uuid, name text, avatar text, exams text[], streak int, history jsonb, total_tasks_completed int,
  focus_today_mins double precision, focus_week_mins double precision, focus_alltime_mins double precision
)
language sql
security definer
set search_path = public
as $$
  select u.id, u.name, u.avatar, u.exams, u.streak, public.public_history(u.history), u.total_tasks_completed,
         fs.today_mins, fs.week_mins, fs.alltime_mins
  from public.user_data u
  cross join lateral public.focus_stats_for_user(
    u.id, u.focus_log, u.tz,
    coalesce(cardinality(u.exams), 0) > 0
      or (jsonb_typeof(u.focus_log) = 'array' and jsonb_array_length(u.focus_log) > 0)
  ) fs
  where lower(u.email) = lower(trim(p_email))
  limit 1;
$$;

-- ── 5. who may call what (signed-in users only, never anon) ─────────────
revoke all on public.leaderboard_view from anon;
grant select on public.leaderboard_view to authenticated;

revoke all on function public.lockin_credit_by_day(uuid, text) from public, anon;
revoke all on function public.focus_stats_for_user(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.lockin_credit_by_day(uuid, text) to authenticated;
grant execute on function public.focus_stats_for_user(uuid, jsonb, text, boolean) to authenticated;

revoke all on function public.friends_leaderboard() from public, anon;
revoke all on function public.find_user_by_email(text) from public, anon;
grant execute on function public.friends_leaderboard() to authenticated;
grant execute on function public.find_user_by_email(text) to authenticated;
