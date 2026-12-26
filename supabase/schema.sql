-- Kos database. Paste all of this into Supabase: SQL Editor, New query, Run.
-- Row level security means each person can only ever read and write their own
-- diary, and can only see the scorecards of families they have joined.

-- Each person's diary, plan, foods, recipes and workouts, one row per document.
create table if not exists public.kos_docs (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  id text not null check (length(id) <= 200),
  data jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.kos_docs enable row level security;
drop policy if exists "Own documents" on public.kos_docs;
create policy "Own documents" on public.kos_docs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Families for the Level board. A family is just a hard-to-guess join code.
create table if not exists public.kos_families (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.kos_members (
  family_code text not null references public.kos_families on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  card jsonb,
  updated_at timestamptz not null default now(),
  primary key (family_code, user_id)
);
alter table public.kos_families enable row level security;
alter table public.kos_members enable row level security;

-- The families the signed-in person belongs to. Security definer avoids the
-- members policy looking itself up forever.
create or replace function public.kos_my_families() returns setof text
  language sql stable security definer set search_path = public as
  $$ select family_code from kos_members where user_id = auth.uid() $$;

-- Lets someone check a code before joining, without listing every family.
create or replace function public.kos_family_exists(fc text) returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from kos_families where code = fc) $$;

drop policy if exists "Make a family" on public.kos_families;
create policy "Make a family" on public.kos_families for insert to authenticated
  with check (created_by = auth.uid());
drop policy if exists "See my families" on public.kos_families;
create policy "See my families" on public.kos_families for select to authenticated
  using (code in (select public.kos_my_families()));

drop policy if exists "See my family's scorecards" on public.kos_members;
create policy "See my family's scorecards" on public.kos_members for select to authenticated
  using (family_code in (select public.kos_my_families()));
drop policy if exists "Join a family" on public.kos_members;
create policy "Join a family" on public.kos_members for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "Update my scorecard" on public.kos_members;
create policy "Update my scorecard" on public.kos_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "Leave a family" on public.kos_members;
create policy "Leave a family" on public.kos_members for delete to authenticated
  using (user_id = auth.uid());

-- A daily allowance for the AI features, so one account can't run up the bill.
create table if not exists public.kos_ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day date not null default current_date,
  n int not null default 0,
  primary key (user_id, day)
);
alter table public.kos_ai_usage enable row level security; -- no policies: only the function below touches it

create or replace function public.kos_ai_tick(daily int) returns boolean
  language plpgsql security definer set search_path = public as $$
declare used int;
begin
  if auth.uid() is null then return false; end if;
  insert into kos_ai_usage (user_id, day, n) values (auth.uid(), current_date, 1)
    on conflict (user_id, day) do update set n = kos_ai_usage.n + 1
    returning n into used;
  return used <= daily;
end $$;
revoke all on function public.kos_ai_tick(int) from public, anon;
grant execute on function public.kos_ai_tick(int) to authenticated;

-- Live updates when the same diary is open on two phones.
do $$ begin
  alter publication supabase_realtime add table public.kos_docs;
exception when duplicate_object then null; end $$;
