# valtik-rls-tester

Black-box tester that verifies **Row-Level Security is actually enforced** on
managed BaaS backends. Supports **Supabase / PostgREST / Hasura / PocketBase**.

Give it two authenticated JWTs (tenant A and tenant B) and, optionally, an
anon/public key. It will:

1. Discover every table or collection exposed by the backend.
2. Query each one with tenant A's token, tenant B's token, and anon.
3. Compare result sets and row-ownership columns.
4. Flag any table where tenant A can read tenant B's rows, or where anon
   access exposes PII-shaped columns.
5. Optionally (opt-in) attempt a cross-tenant `INSERT` to catch
   tenant-impersonation via write.

This is the primitive pentesters rebuild from scratch on every BaaS
engagement. Now it's one command.

## Install

```bash
npx valtik-rls-tester --help
# or install globally
npm i -g valtik-rls-tester
```

Requires Node 20+.

## Usage

```bash
# Auto-detect backend
npx valtik-rls-tester https://xyz.supabase.co \
  --token-a eyJ...tenantA \
  --token-b eyJ...tenantB \
  --anon-key eyJ...publicAnonKey

# Hasura
npx valtik-rls-tester https://api.example.com/v1/graphql \
  --backend hasura \
  --token-a eyJ... --token-b eyJ...

# PocketBase
npx valtik-rls-tester https://pb.example.com \
  --backend pocketbase \
  --token-a <user-A-token> --token-b <user-B-token>

# Machine-readable output for CI
npx valtik-rls-tester https://xyz.supabase.co \
  --token-a ... --token-b ... --anon-key ... \
  --json --fail-on high
```

### Options

| Flag | Purpose |
|---|---|
| `--token-a <jwt>` | Token for tenant A |
| `--token-b <jwt>` | Token for tenant B |
| `--anon-key <key>` | Anon/public API key (for unauthenticated probes) |
| `--backend <type>` | `supabase`, `postgrest`, `hasura`, `pocketbase`, or `auto` (default) |
| `--tables <list>` | Limit to specific comma-separated table/collection names |
| `--write-tests` | Also attempt cross-tenant write probes. **Modifies data. Off by default.** |
| `--json` | Machine-readable JSON output |
| `--fail-on <level>` | Exit non-zero on severity >= `info` / `low` / `medium` / `high` / `critical` |
| `--timeout <s>` | Per-request timeout (default 10) |
| `--delay-ms <n>` | Delay between requests in ms (default 200) |

## What counts as a leak

For each `(table, tokenA, tokenB)` triple:

- **Cross-tenant read leak (CRITICAL)** — tenant A's query returns rows whose
  `user_id` / `tenant_id` / `org_id` / `owner_id` column equals tenant B's
  identity, **or** the two tenants return overlapping row IDs.
- **Anon PII leak (CRITICAL)** — the anon key returns rows with `email`,
  `phone`, `full_name`, `ssn`, `dob`, etc.
- **Anon access (MEDIUM)** — anon returns rows on a table with no obvious PII
  but you should verify that is intended.
- **Tenant impersonation via write (CRITICAL)** — with `--write-tests`,
  tenant A's token succeeds in `INSERT`-ing a row owned by tenant B.

## DISCLAIMER

You must have **explicit authorization** to test the target.

- Read probes are the default and are low-impact, but are still unauthorized
  access without permission.
- `--write-tests` **inserts rows** into the target backend and then attempts
  cleanup. If cleanup fails, you are responsible for manually removing the
  sentinel-tagged (`[WRITE-TEST-ARTIFACT]`) rows.
- Rate limit defaults to one request per 200 ms for courtesy. Adjust via
  `--delay-ms` but respect the target.

This tool is provided under the MIT license with no warranty. Use it on
systems you own, systems you are contracted to test, or bug-bounty scope
where dynamic testing is in-scope.

## Common RLS fixes

### Supabase / PostgREST

```sql
-- Enable RLS on the table
alter table public.comments enable row level security;

-- Only owner can read
create policy "owner read" on public.comments
  for select using (owner_id = auth.uid());

-- Only owner can insert (blocks cross-tenant write)
create policy "owner insert" on public.comments
  for insert with check (owner_id = auth.uid());
```

### Hasura

In the Hasura console, set Select / Insert permissions on every table for
every role (including `anonymous`) with a row filter that matches
`X-Hasura-User-Id` / `X-Hasura-Org-Id`.

### PocketBase

On each collection, set `listRule` / `viewRule` / `createRule` to something
like `@request.auth.id = user` instead of leaving them blank.

## Related reading

- Valtik Studios' managed-BaaS pentest methodology:
  https://valtikstudios.com/blog/supabase-rls-bypass
- Supabase official RLS guide:
  https://supabase.com/docs/guides/auth/row-level-security

## Services

If you need a human pentester to go deeper than this tool — chain the leaks
into account takeover, probe the auth provider, test webhook forgery, review
the function source — Valtik Studios does that:
https://valtikstudios.com

## License

MIT (c) Valtik Studios
