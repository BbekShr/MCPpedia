-- Neon Auth (managed Better Auth) replaces Supabase Auth.
--
-- Neon owns neon_auth.*, and the database owner may not create triggers there,
-- so the old on_auth_user_created -> handle_new_user() trigger cannot exist.
-- The OAuth callback calls ensure_profile() instead. auth.users stays as a thin
-- mirror (id, last sign-in) because every user foreign key points at it.

alter table auth.users add column if not exists last_sign_in_at timestamptz;

create or replace function public.ensure_profile(p_user_id uuid)
returns table (username_set boolean, new_github_id text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  u record;
  placeholder text;
  created boolean := false;
begin
  select a.name, a.image into u from neon_auth."user" a where a.id = p_user_id;
  if not found then
    raise exception 'no such auth user';
  end if;

  insert into auth.users (id, last_sign_in_at) values (p_user_id, now())
  on conflict (id) do update set last_sign_in_at = excluded.last_sign_in_at;

  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    loop
      placeholder := 'user-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
      exit when not exists (select 1 from public.profiles p where p.username = placeholder);
    end loop;

    -- display_name is public: never let an email address through as a name.
    insert into public.profiles (id, username, username_set, display_name, avatar_url)
    values (
      p_user_id,
      placeholder,
      false,
      case when u.name like '%@%' then null else nullif(left(u.name, 255), '') end,
      case when u.image ~ '^https://' and char_length(u.image) <= 500 then u.image end
    )
    on conflict (id) do nothing;
    created := found;
  end if;

  return query
    select p.username_set,
           case when created then (
             select a."accountId" from neon_auth.account a
             where a."userId" = p_user_id and a."providerId" = 'github'
             limit 1
           ) end
    from public.profiles p
    where p.id = p_user_id;
end;
$$;

create or replace function public.sign_in_recency()
returns table (total bigint, last_24h bigint, last_7d bigint, last_30d bigint, never bigint)
language sql
stable
security definer
set search_path to ''
as $$
  select count(*),
         count(*) filter (where last_sign_in_at >= now() - interval '1 day'),
         count(*) filter (where last_sign_in_at >= now() - interval '7 days'),
         count(*) filter (where last_sign_in_at >= now() - interval '30 days'),
         count(*) filter (where last_sign_in_at is null)
  from auth.users;
$$;

-- Default privileges hand EXECUTE to every API role; these two are server-only.
revoke all on function public.ensure_profile(uuid) from public, anon, authenticated;
revoke all on function public.sign_in_recency() from public, anon, authenticated;
grant execute on function public.ensure_profile(uuid) to service_role;
grant execute on function public.sign_in_recency() to service_role;
