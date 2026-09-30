-- DevStation application state. auth.users/auth.identities/auth.sessions remain
-- Supabase Auth's authoritative identity and session records.
create extension if not exists pgcrypto;
create schema if not exists app_private;
revoke all on schema app_private from public;
grant usage on schema app_private to authenticated;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function app_private.create_profile_for_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 160))
  on conflict (user_id) do nothing;
  return new;
end;
$$;
create trigger auth_user_profile_created after insert on auth.users
for each row execute function app_private.create_profile_for_auth_user();
insert into public.profiles (user_id, display_name)
select id, left(coalesce(raw_user_meta_data ->> 'full_name', ''), 160) from auth.users
on conflict (user_id) do nothing;

create table public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);

create table public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  chain_family text not null default 'evm',
  verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (chain_family, address)
);
create index wallets_user_idx on public.wallets(user_id);

create table public.wallet_link_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  address text not null,
  challenge text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index wallet_link_challenges_user_idx on public.wallet_link_challenges(user_id, expires_at);

create table public.developer_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text unique,
  bio text not null default '',
  created_at timestamptz not null default now()
);

create table public.qie_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  wallet_id uuid not null references public.wallets(id) on delete cascade,
  chain_id integer not null,
  identity_address text not null,
  verified_at timestamptz not null,
  unique (chain_id, identity_address)
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '',
  kind text not null default 'general',
  network text,
  github_repo text,
  source_kind text not null default 'new',
  legacy_source_id text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index projects_owner_updated_idx on public.projects(owner_id, updated_at desc);
create unique index projects_legacy_source_idx on public.projects(owner_id, legacy_source_id)
  where legacy_source_id is not null;

create table public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- This function is private because project and membership policies otherwise
-- recurse through each other. The caller's verified Auth ID is always used.
create function app_private.project_access(p_project uuid, p_edit boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.projects p
    where p.id = p_project and (
      p.owner_id = (select auth.uid()) or exists (
        select 1 from public.project_members m
        where m.project_id = p.id and m.user_id = (select auth.uid())
          and (not p_edit or m.role in ('owner', 'editor'))
      )
    )
  );
$$;
revoke all on function app_private.project_access(uuid, boolean) from public;
grant execute on function app_private.project_access(uuid, boolean) to authenticated;

create table public.project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  path text not null,
  storage_path text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bigint not null check (bytes >= 0),
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (project_id, path)
);

-- Snapshots are private and only the trusted server can upload or download.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-snapshots', 'project-snapshots', false, 20000000, array['application/json'])
on conflict (id) do nothing;

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_owner_updated_idx on public.conversations(owner_id, updated_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'tool')),
  content text not null,
  created_at timestamptz not null default now()
);
create index messages_conversation_time_idx on public.messages(conversation_id, created_at);

create table public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  status text not null check (status in ('queued','planning','running','waiting','completed','failed','cancelled')),
  intent text,
  plan jsonb,
  runner_id text,
  error_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.tool_executions (
  id uuid primary key default gen_random_uuid(),
  agent_session_id uuid not null references public.agent_sessions(id) on delete cascade,
  tool text not null,
  status text not null check (status in ('pending','running','waiting_approval','completed','failed','cancelled')),
  summary text not null default '',
  details jsonb,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.deployments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete set null,
  user_id uuid not null references auth.users(id),
  wallet_id uuid references public.wallets(id) on delete set null,
  chain_id integer,
  environment text not null check (environment in ('testnet','mainnet','preview','production')),
  kind text not null check (kind in ('contract','application')),
  status text not null,
  contract_address text,
  tx_hash text,
  deployment_url text,
  verification_url text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (chain_id, tx_hash)
);
create index deployments_user_time_idx on public.deployments(user_id, created_at desc);

create table public.generated_apps (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  deployment_id uuid references public.deployments(id) on delete set null,
  slug text,
  url text,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);
create unique index generated_apps_project_unique on public.generated_apps(project_id);

create table public.templates (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text not null default '',
  kind text not null,
  version text not null default '1',
  is_public boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.template_usage (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.templates(id),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  used_at timestamptz not null default now()
);

create table public.cli_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  device_name text,
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  event_name text not null,
  properties jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);
create index usage_events_name_time_idx on public.usage_events(event_name, occurred_at desc);
create index usage_events_user_time_idx on public.usage_events(user_id, occurred_at desc);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  provider_ref text not null unique,
  status text not null,
  plan text not null,
  updated_at timestamptz not null default now()
);
create table public.entitlements (
  user_id uuid not null references auth.users(id) on delete cascade,
  capability text not null,
  limit_value bigint,
  expires_at timestamptz,
  primary key (user_id, capability)
);
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.acquisition_attribution (
  user_id uuid primary key references auth.users(id) on delete cascade,
  source text not null check (source in ('qie','zealy','hackathon','ambassador','x','discord','linkedin','direct','other')),
  campaign text,
  recorded_at timestamptz not null default now()
);

-- No browser role can write trusted project, wallet, deployment or analytics
-- records directly. Server routes validate the Auth user and write them.
alter table public.profiles enable row level security;
alter table public.admin_users enable row level security;
alter table public.wallets enable row level security;
alter table public.wallet_link_challenges enable row level security;
alter table public.developer_profiles enable row level security;
alter table public.qie_identities enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_files enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.agent_sessions enable row level security;
alter table public.tool_executions enable row level security;
alter table public.deployments enable row level security;
alter table public.generated_apps enable row level security;
alter table public.templates enable row level security;
alter table public.template_usage enable row level security;
alter table public.cli_sessions enable row level security;
alter table public.usage_events enable row level security;
alter table public.subscriptions enable row level security;
alter table public.entitlements enable row level security;
alter table public.notifications enable row level security;
alter table public.acquisition_attribution enable row level security;

create policy profiles_read on public.profiles for select to authenticated using (user_id = (select auth.uid()));
create policy wallets_read on public.wallets for select to authenticated using (user_id = (select auth.uid()));
create policy developer_profiles_read on public.developer_profiles for select to authenticated using (user_id = (select auth.uid()));
create policy qie_identities_read on public.qie_identities for select to authenticated using (user_id = (select auth.uid()));
create policy projects_read on public.projects for select to authenticated using (app_private.project_access(id));
create policy project_members_read on public.project_members for select to authenticated using (app_private.project_access(project_id));
create policy project_files_read on public.project_files for select to authenticated using (app_private.project_access(project_id));
create policy conversations_read on public.conversations for select to authenticated using (
  owner_id = (select auth.uid()) or (project_id is not null and app_private.project_access(project_id))
);
create policy messages_read on public.messages for select to authenticated using (
  exists (select 1 from public.conversations c where c.id = conversation_id and
    (c.owner_id = (select auth.uid()) or (c.project_id is not null and app_private.project_access(c.project_id))))
);
create policy agent_sessions_read on public.agent_sessions for select to authenticated using (
  exists (select 1 from public.conversations c where c.id = conversation_id and
    (c.owner_id = (select auth.uid()) or (c.project_id is not null and app_private.project_access(c.project_id))))
);
create policy tool_executions_read on public.tool_executions for select to authenticated using (
  exists (select 1 from public.agent_sessions s join public.conversations c on c.id = s.conversation_id
    where s.id = agent_session_id and (c.owner_id = (select auth.uid()) or
      (c.project_id is not null and app_private.project_access(c.project_id))))
);
create policy deployments_read on public.deployments for select to authenticated using (
  user_id = (select auth.uid()) or (project_id is not null and app_private.project_access(project_id))
);
create policy generated_apps_read on public.generated_apps for select to authenticated using (app_private.project_access(project_id));
create policy templates_read on public.templates for select to authenticated using (is_public);
create policy template_usage_read on public.template_usage for select to authenticated using (user_id = (select auth.uid()));
create policy cli_sessions_read on public.cli_sessions for select to authenticated using (user_id = (select auth.uid()));
create policy subscriptions_read on public.subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy entitlements_read on public.entitlements for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_read on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy acquisition_attribution_read on public.acquisition_attribution for select to authenticated using (user_id = (select auth.uid()));

-- Events are server-only. No Data API read or write policy is granted.

create function public.admin_product_metrics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not exists (
    select 1 from public.admin_users where user_id = (select auth.uid())
  ) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'registeredUsers', (select count(*) from public.profiles),
    'newUsers7d', (select count(*) from public.profiles where created_at >= now() - interval '7 days'),
    'dau', (select count(distinct user_id) from public.usage_events where occurred_at >= now() - interval '1 day'),
    'wau', (select count(distinct user_id) from public.usage_events where occurred_at >= now() - interval '7 days'),
    'mau', (select count(distinct user_id) from public.usage_events where occurred_at >= now() - interval '30 days'),
    'returningUsers7d', (select count(distinct e.user_id) from public.usage_events e
      join public.profiles p on p.user_id = e.user_id
      where e.occurred_at >= now() - interval '7 days' and p.created_at < now() - interval '7 days'),
    'projects', (select count(*) from public.projects),
    'conversations', (select count(*) from public.conversations),
    'agentRuns', (select count(*) from public.agent_sessions),
    'agentSucceeded', (select count(*) from public.agent_sessions where status = 'completed'),
    'agentFailed', (select count(*) from public.agent_sessions where status = 'failed'),
    'deployments', (select count(*) from public.deployments where status = 'confirmed'),
    'qieDeployments', (select count(*) from public.deployments where status = 'confirmed' and chain_id in (1983,1990)),
    'botDeployments', (select count(*) from public.deployments where status = 'confirmed' and chain_id in (968,677)),
    'generatedApps', (select count(*) from public.generated_apps),
    'cliUsers', (select count(distinct user_id) from public.cli_sessions where revoked_at is null),
    'templateUses', (select count(*) from public.template_usage),
    'signupToPrompt', (select count(distinct user_id) from public.usage_events where event_name = 'agent_prompt'),
    'promptToProject', (select count(distinct user_id) from public.usage_events where event_name = 'project_created'),
    'projectToBuild', (select count(distinct user_id) from public.usage_events where event_name = 'agent_completed'),
    'acquisition', (select coalesce(jsonb_object_agg(source, total), '{}'::jsonb) from
      (select source, count(*) total from public.acquisition_attribution group by source) by_source)
  );
end;
$$;
revoke all on function public.admin_product_metrics() from public;
grant execute on function public.admin_product_metrics() to authenticated;

-- Count and reserve a model turn atomically across serverless instances. A
-- profile row is the per-user lock; entitlements can raise/lower the limit.
create function public.consume_agent_turn()
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  account_id uuid := (select auth.uid());
  hourly_limit bigint;
  used bigint;
begin
  if account_id is null then return false; end if;
  perform 1 from public.profiles where user_id = account_id for update;
  select coalesce((select limit_value from public.entitlements
    where user_id = account_id and capability = 'agent_turns_per_hour'
      and (expires_at is null or expires_at > now())), 40) into hourly_limit;
  select count(*) into used from public.usage_events
    where user_id = account_id and event_name = 'agent_prompt'
      and occurred_at >= now() - interval '1 hour';
  if used >= hourly_limit then return false; end if;
  insert into public.usage_events (user_id, event_name) values (account_id, 'agent_prompt');
  return true;
end;
$$;
revoke all on function public.consume_agent_turn() from public;
grant execute on function public.consume_agent_turn() to authenticated;

-- Explicit Data API grants. RLS then limits rows; all mutations use trusted
-- server routes after validating the account and project role.
revoke all on public.profiles, public.admin_users, public.wallets, public.wallet_link_challenges,
  public.developer_profiles, public.qie_identities, public.projects, public.project_members,
  public.project_files, public.conversations, public.messages, public.agent_sessions,
  public.tool_executions, public.deployments, public.generated_apps, public.templates,
  public.template_usage, public.cli_sessions, public.usage_events, public.subscriptions,
  public.entitlements, public.notifications, public.acquisition_attribution from anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.profiles, public.wallets, public.developer_profiles, public.qie_identities,
  public.projects, public.project_members, public.project_files, public.conversations,
  public.messages, public.agent_sessions, public.tool_executions, public.deployments,
  public.generated_apps, public.templates, public.template_usage, public.cli_sessions,
  public.subscriptions, public.entitlements, public.notifications, public.acquisition_attribution
  to authenticated;
