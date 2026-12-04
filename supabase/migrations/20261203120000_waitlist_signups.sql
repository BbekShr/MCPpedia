-- Waitlist signups for products that are not built yet (first: 'watch', the
-- paid stack-monitoring test on /watch). Kept apart from newsletter_subscribers
-- so a signup measures interest in one product and never becomes a newsletter
-- subscription the person did not ask for.
create table if not exists public.waitlist_signups (
  id uuid primary key default gen_random_uuid(),
  email text not null check (char_length(email) <= 320),
  product text not null check (char_length(product) <= 40),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (email, product)
);

alter table public.waitlist_signups enable row level security;

-- No policies: no public read or write. The API route writes with the service
-- role, as newsletter_subscribers does.
