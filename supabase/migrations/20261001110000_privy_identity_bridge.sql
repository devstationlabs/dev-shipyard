-- Privy authenticates the user; Supabase keeps the existing application UUID,
-- projects, RLS policies, and historical deployments. A verified Privy DID may
-- map to exactly one existing application account, and vice versa.
create table public.privy_identities (
  privy_did text primary key check (privy_did ~ '^did:privy:[A-Za-z0-9]+$'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  linked_at timestamptz not null default now()
);
alter table public.privy_identities enable row level security;
revoke all on public.privy_identities from anon, authenticated;
grant select, insert on public.privy_identities to service_role;
create policy privy_identity_server_access on public.privy_identities
  for all to service_role using (true) with check (true);
