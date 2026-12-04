-- Sponsored placements sold by hand (see /sponsor). A row is one booking: who,
-- what the slot says, where it shows and for which dates. Nothing here is read
-- by the scoring code, and a sponsored server keeps its computed score.
create table if not exists public.sponsorships (
  id uuid primary key default gen_random_uuid(),
  sponsor_name text not null check (char_length(sponsor_name) between 1 and 80),
  headline text not null check (char_length(headline) between 1 and 80),
  body text not null check (char_length(body) between 1 and 200),
  url text not null check (url ~ '^https://' and char_length(url) <= 500),
  -- Set when the sponsor is a listed server, so the slot can show its real score.
  server_slug text check (server_slug is null or char_length(server_slug) <= 200),
  placement text not null check (placement in ('home', 'category')),
  category text check (category is null or char_length(category) <= 60),
  starts_on date not null,
  ends_on date not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on),
  check ((placement = 'category') = (category is not null))
);

create index if not exists sponsorships_live_idx
  on public.sponsorships (placement, starts_on, ends_on) where active;

-- One row per booking per day, so a sponsor report is a sum over a date range.
create table if not exists public.sponsorship_stats (
  sponsorship_id uuid not null references public.sponsorships (id) on delete cascade,
  day date not null,
  views integer not null default 0,
  clicks integer not null default 0,
  primary key (sponsorship_id, day)
);

alter table public.sponsorships enable row level security;
alter table public.sponsorship_stats enable row level security;

-- No policies: no public read or write. The API routes use the service role,
-- as waitlist_signups does.

create or replace function public.record_sponsorship_event(p_id uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_kind not in ('view', 'click') then
    raise exception 'unknown sponsorship event kind: %', p_kind;
  end if;

  -- The join drops events for a booking that does not exist, is switched off or
  -- is outside its dates, so a stale page cannot inflate a finished placement.
  insert into public.sponsorship_stats (sponsorship_id, day, views, clicks)
  select s.id,
         (now() at time zone 'utc')::date,
         (p_kind = 'view')::int,
         (p_kind = 'click')::int
    from public.sponsorships s
   where s.id = p_id
     and s.active
     and (now() at time zone 'utc')::date between s.starts_on and s.ends_on
  on conflict (sponsorship_id, day) do update
     set views = public.sponsorship_stats.views + excluded.views,
         clicks = public.sponsorship_stats.clicks + excluded.clicks;
end;
$$;

revoke all on function public.record_sponsorship_event(uuid, text) from public, anon, authenticated;
grant execute on function public.record_sponsorship_event(uuid, text) to service_role;

-- Lifetime totals per booking for the admin screen. Summed in the database so
-- the answer does not depend on PostgREST's row cap as daily rows pile up.
-- Only service_role can select it (the revoke below keeps it out of the public
-- API), so it needs no security_invoker, which would also require Postgres 15.
create or replace view public.sponsorship_totals as
select sponsorship_id,
       sum(views)::int as views,
       sum(clicks)::int as clicks
  from public.sponsorship_stats
 group by sponsorship_id;

revoke all on public.sponsorship_totals from public, anon, authenticated;
grant select on public.sponsorship_totals to service_role;
