-- ─────────────────────────────────────────────────────────────────────────
-- The schedule, saved on the account
-- ─────────────────────────────────────────────────────────────────────────
-- Run this whole file once in the Supabase SQL Editor (the normal "Run" is
-- fine). It is idempotent, so running it again changes nothing.
--
-- Why: until now the schedule was saved only on the phone, so it stayed on
-- the phone after logging out (and showed under the next account) and was
-- missing on a second phone or laptop. With this table each account has its
-- own schedule online; the app saves to it and reads from it.
--
-- One row per account. `data` is the whole schedule as JSON (blocks, sleep,
-- colour names, days off, ...). `rev` goes up by one on every save and the
-- app saves only if rev is still what it just read, so two devices can never
-- silently overwrite each other (the second one reads again, merges, saves).
--
-- Safe before the app update ships: nothing reads this table yet. Safe
-- after: until it exists the app keeps the schedule on the phone and tries
-- again later.

create table if not exists public.user_schedules (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  rev bigint not null default 1,
  updated_at timestamptz not null default now()
);

-- A schedule is small (a few KB). The cap only stops a broken or hostile
-- client from filling the database.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_schedules_data_ok' and conrelid = 'public.user_schedules'::regclass) then
    alter table public.user_schedules
      add constraint user_schedules_data_ok
      check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 524288);
  end if;
end $$;

create or replace function public.user_schedules_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_schedules_touch on public.user_schedules;
create trigger user_schedules_touch
  before update on public.user_schedules
  for each row execute function public.user_schedules_touch();

alter table public.user_schedules enable row level security;

-- Only the owner can see or change their row, nobody else, full stop.
drop policy if exists "user can read own schedule" on public.user_schedules;
create policy "user can read own schedule"
  on public.user_schedules for select
  using (auth.uid() = user_id);

drop policy if exists "user can insert own schedule" on public.user_schedules;
create policy "user can insert own schedule"
  on public.user_schedules for insert
  with check (auth.uid() = user_id);

drop policy if exists "user can update own schedule" on public.user_schedules;
create policy "user can update own schedule"
  on public.user_schedules for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user can delete own schedule" on public.user_schedules;
create policy "user can delete own schedule"
  on public.user_schedules for delete
  using (auth.uid() = user_id);

-- Explicit grants (Supabase no longer grants new tables automatically). No
-- anon access: every request here is a signed-in session.
revoke all on public.user_schedules from anon;
grant select, insert, update, delete on public.user_schedules to authenticated;
grant all on public.user_schedules to service_role;
