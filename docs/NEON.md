# Neon: database, Data API and sign-in

MCPpedia's Postgres, its REST API (the Neon **Data API**, PostgREST-compatible)
and its sign-in (**Neon Auth**, managed Better Auth) all run in the Neon project
`mcppedia`. `@supabase/supabase-js` stays as the query client for the Data API;
nothing calls a Supabase service.

## Tokens

The Data API rejects any request without a JWT and runs each one as the database
role named in the token's `role` claim. Three kinds of token reach it:

| Token | Role | Signed by |
|---|---|---|
| `NEXT_PUBLIC_NEON_ANON_KEY` (public) | `anon` | MCPpedia's key |
| `NEON_SERVICE_ROLE_KEY` (**secret**, bypasses RLS) | `service_role` | MCPpedia's key |
| The visitor's session token, about 15 minutes | `authenticated` | Neon Auth |

The Data API accepts only **one** key list (JWKS URL). Ours is `jwks.json` in the
project's public `jwks` bucket and holds both public keys. `bots/auth-keys-probe.ts`
runs every 6 hours and goes red if Neon Auth starts using a key that is not listed.

**If the probe is red:** add the new key from
`$NEON_AUTH_BASE_URL/.well-known/jwks.json` to `jwks.json`, keeping the existing
entries, and upload it again. Neon caches the list, so allow up to an hour.

**If the service-role key leaks:** sign new `anon` and `service_role` tokens with
a new key, replace MCPpedia's entry in `jwks.json`, and update both secrets. The
old tokens stop working once Neon's cache expires.

## Sign-in

- `/api/auth/*` proxies three Neon Auth endpoints, so the session cookie is
  first-party and HttpOnly.
- `/auth/callback` trades the one-time verifier for that cookie, then calls
  `ensure_profile()`. Neon owns the `neon_auth` schema and does not allow triggers
  on it, so this call replaces the old `handle_new_user()` trigger.
- `auth.users` is a thin mirror (id, last sign-in) that user foreign keys point at.
- `mcppedia_session` is a readable hint cookie that saves anonymous visitors a
  request per page. It grants nothing.
- Each provider's redirect URI is `$NEON_AUTH_BASE_URL/callback/<github|google>`.
  Email and password sign-in is turned off on purpose.

## Settings

| Name | GitHub secret | Worker secret |
|---|---|---|
| `NEON_DATA_API_URL` (ends in `/neondb`, without `/rest/v1`) | yes | |
| `NEON_ANON_KEY` | yes | |
| `NEON_SERVICE_ROLE_KEY` | yes | yes |
| `NEON_DATABASE_URL` (direct, not the `-pooler` host; without `channel_binding`, which the Supabase CLI rejects) | yes | |
| `NEON_API_KEY` (refreshes the Data API schema cache) | yes | |

`NEON_AUTH_BASE_URL` is public and is set in `wrangler.jsonc`.

## Migrations

`migrate.yml` still uses the Supabase CLI's `db push`, which works with any
Postgres, and then refreshes the Data API's schema cache. New tables and columns
are invisible to the API until that refresh; `notify pgrst` does nothing here.
