-- ─────────────────────────────────────────────────────────────────────────
-- 7 Day Lock In on the leaderboard: a badge, not free hours
-- ─────────────────────────────────────────────────────────────────────────
-- Run this whole file once in the Supabase SQL Editor (choose "Run without
-- RLS" if asked, it creates no tables). It is idempotent. Run it AFTER
-- 20261126_server_side_stats.sql (it replaces functions that file made).
--
-- What changes (owner's decision, 28 Nov 2026)
--   1. Nobody gets the 12-hours-a-day Lock In credit on the leaderboard any
--      more. The leaderboard counts real focus time only.
--   2. Anyone whose 7 Day Lock In is running right now is flagged
--      (lockin_active). The app shows them only in the Hall of Fame, with a
--      flame, their name in a black box and "LOCKED IN" where the hours go.
--      When the Lock In ends or is left, they are an ordinary player again.
--
-- Safe before the app update ships: the old build keeps working. It shows
-- people with their real hours only (no credit), and ignores the new column.
-- Same columns as before, plus lockin_active at the end.

-- ── 1. is this person in a Lock In right now? ───────────────────────────
-- security definer: it reads challenge tables that row-level security hides
-- from other players. It only says yes or no, which the leaderboard now shows.
create or replace function public.lockin_running(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.challenge_members m
    join public.challenges c on c.id = m.challenge_id
    where m.user_id = p_uid
      and c.start_at is not null
      and c.start_at <= now()
      and now() < c.start_at + make_interval(days => c.days)
      and m.quit_at is null
      and coalesce(m.status, 'active') <> 'quit'
  );
$$;

-- ── 2. leaderboard time = real focus time only ──────────────────────────
-- Same signature as before (the view and functions below call it the same
-- way), but the Lock In credit is gone. Credit entries an older app version
-- put inside focus_log (session ids starting "lockin-") are still ignored.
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
  )
  select
    coalesce(sum(case when e.day = t.today then e.mins else 0 end), 0)::double precision,
    coalesce(sum(case when e.day >= t.today - 6 then e.mins else 0 end), 0)::double precision,
    coalesce(sum(e.mins), 0)::double precision
  from entries e cross join t;
$$;

-- The old per-day credit function is not used by anything now.
drop function if exists public.lockin_credit_by_day(uuid, text);

-- ── 3. leaderboard_view and friends_leaderboard get lockin_active ───────
drop view if exists public.leaderboard_view;

create view public.leaderboard_view as
select u.id, u.name, u.avatar, u.exams, u.streak, public.public_history(u.history) as history,
       u.total_tasks_completed,
       fs.today_mins as focus_today_mins,
       fs.week_mins as focus_week_mins,
       fs.alltime_mins as focus_alltime_mins,
       public.lockin_running(u.id) as lockin_active
from public.user_data u
cross join lateral public.focus_stats_for_user(
  u.id, u.focus_log, u.tz,
  coalesce(cardinality(u.exams), 0) > 0
    or (jsonb_typeof(u.focus_log) = 'array' and jsonb_array_length(u.focus_log) > 0)
) fs;

-- A function whose result columns change has to be dropped first.
drop function if exists public.friends_leaderboard();

create function public.friends_leaderboard()
returns table (
  id uuid, name text, avatar text, exams text[], streak int, history jsonb, total_tasks_completed int,
  focus_today_mins double precision, focus_week_mins double precision, focus_alltime_mins double precision,
  lockin_active boolean
)
language sql
security definer
set search_path = public
as $$
  select u.id, u.name, u.avatar, u.exams, u.streak, public.public_history(u.history), u.total_tasks_completed,
         fs.today_mins, fs.week_mins, fs.alltime_mins,
         public.lockin_running(u.id)
  from public.user_data u
  join public.friendships f on f.friend_id = u.id
  cross join lateral public.focus_stats_for_user(
    u.id, u.focus_log, u.tz,
    coalesce(cardinality(u.exams), 0) > 0
      or (jsonb_typeof(u.focus_log) = 'array' and jsonb_array_length(u.focus_log) > 0)
  ) fs
  where f.user_id = auth.uid();
$$;

-- find_user_by_email keeps its columns; its hours are real focus time now too
-- (it calls focus_stats_for_user, replaced above), so it needs no change.

-- ── 4. who may call what (signed-in users only, never anon) ─────────────
revoke all on public.leaderboard_view from anon;
grant select on public.leaderboard_view to authenticated;

revoke all on function public.lockin_running(uuid) from public, anon;
grant execute on function public.lockin_running(uuid) to authenticated;

revoke all on function public.focus_stats_for_user(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.focus_stats_for_user(uuid, jsonb, text, boolean) to authenticated;

revoke all on function public.friends_leaderboard() from public, anon;
grant execute on function public.friends_leaderboard() to authenticated;
