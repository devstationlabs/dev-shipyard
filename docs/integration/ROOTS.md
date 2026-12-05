# The Coding Agent (formerly Roots) inside DevStation

The Coding Agent used to be a separate app, "Roots", at roots.devstation.online
(its own repository, deployed on Vercel). It now lives in this repository and
on the same Netlify site as the console:

| What                    | Where                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| The agent               | https://console.devstation.online/agent                                                         |
| Its other pages         | `/agent/credits`, `/agent/publish`, `/agent/connections`, `/agent/account`, `/agent/admin/*`, … |
| Its APIs                | `/api/agent/*`                                                                                  |
| roots.devstation.online | Redirects (301) to `/agent` on the console, keeping the path and query                          |
| Its docs                | https://docs.devstation.online/coding-agent (`src/routes/docs.coding-agent.tsx`)                |

Nothing is connected to the old Roots deployment any more. The old repository
was only read during the merge and was not changed.

## How it fits together

- **Sign-in.** The agent uses DevStation's own accounts: the same email,
  password and confirm code as Hackathons (`src/lib/users`). Once signed in,
  `POST /api/agent/session` issues the agent's own session cookie
  (`__Host-devstation_agent`, `src/lib/coding-agent/claims.server.ts`). An
  account's agent data is keyed to a stable address made from its email
  (`src/lib/auth/account.server.ts`). The console's wallet grant
  (`src/lib/agent-access`) is separate and unchanged.
- **Data.** Projects, credits, model usage, connected accounts, published
  sites, feedback and admin settings are kept in a **Supabase project of the
  agent's own** (Postgres plus one storage bucket). The rest of DevStation
  keeps using Netlify Blobs. See "Supabase" below.
- **Where the agent runs.** Each project gets a Vercel Sandbox (a Firecracker
  microVM) that runs the agent server (`services/runner`, bundled into
  `src/lib/orchestrator/agent-server.gen.mjs` at build time). See "Vercel
  Sandbox" below.
- **Model calls.** The sandbox has no model keys. Each model call goes back to
  `/api/agent/model` with a short-lived pass for that turn. The server checks
  the plan and limits, makes the call with its own key, and records the cost.
- **Publishing.** "Publish" puts the built app at `<name>.devstation.online`,
  the same addresses the console's own publishing uses. See "Publishing" below.
- **Payments.** Buying credit and Pro (Stripe, Paystack) are **switched off**.
  The buttons are hidden and the payment webhooks answer 404. To switch them on
  later, set `AGENT_PAYMENTS_ENABLED=true` along with the provider keys. Until
  then, credit comes only from an admin (`/agent/admin/access`) or from each
  account's free daily allowance.

## The interface

/agent is DevStation Roots, an app of its own inside DevStation: layered
near-blacks on DevStation's #191919, each surface one step lighter, hairline
borders, Geist with Geist Mono for bracketed taglines, white primary buttons,
10-16px corners, and DevStation's orange used sparingly as the one accent.

- **Sidebar** (`src/components/coding-agent/AgentSidebar.tsx`): new project,
  search, templates, the projects, credits, connected accounts, updates,
  feedback, docs and the way back to the DevStation console. Beside the page
  on a wide screen, foldable, and the phone's menu.
- **Home:** a tagline, a large two-tone greeting, the message box in a framed
  card with ready-made asks as chips, the three steps ("01 / Describe it")
  for a first visit, then your projects and the templates as large cards.
- **Workspace:** the top bar has Preview / Code /
  Activity and Publish; the app being built sits as a card on a lighter
  canvas on the left, and the agent panel is on the right: a project
  switcher and "+" at its head, the conversation, and the message box with
  the mode and model pickers and a round white send button.
- **Pages** (credits, account, publish, connections, updates, admin) share
  the same frame and heading style.

All of it is scoped to /agent: the root layout puts `agent-app` on `<html>`
while an /agent page is open (`src/styles.css`), so the console, marketplace,
hackathon and showcase are unchanged.

## Netlify limits, and the model relay

Netlify stops a request after 60 seconds, streamed or not. A premium model call
can ask for up to 32,000 tokens and take longer than that. So on Netlify, model
calls go through a relay (`src/lib/coding-agent/model-relay.server.ts`):

1. The sandbox sends the call as usual, with the header `x-devstation-relay: 1`.
2. The server runs every check, reserves the cost, stores the job in Netlify
   Blobs, and asks the **background function** `agent-model-background` to run
   it. Background functions run for up to 15 minutes. The job is stored in
   Blobs because a background function's own payload is capped at 256 KB, and
   a model request can be up to 3.8 MB. The server answers `{"relay": id}`.
3. The background function runs the job exactly once, and writes the model's
   output to Blobs about once a second.
4. The sandbox polls `GET /api/agent/model/relay?id=…&from=n` with its pass.
   Each poll waits up to 20 seconds for new output. A cancelled turn sends
   `DELETE` to stop the call.

The relay is on wherever Netlify Blobs is available. Set `AGENT_MODEL_RELAY=on`
or `off` to force it. Elsewhere the reply streams directly, as before.

`agent-model-background` is made by `scripts/build-netlify-functions.ts`, which
`bun run build` runs after `vite build`. It is a copy of the server bundle with
an entry that hands its request to `/api/agent/model/relay`. The same script
adds `agent-sandbox-sweep`, a scheduled function (daily at 03:17 UTC). It calls
`/api/agent/cron/sandboxes` with `CRON_SECRET`, which deletes abandoned
sandboxes and relay output older than an hour.

## Vercel Sandbox: why it still works with the Vercel deployment deleted

The old Roots _website_ was a Vercel deployment. The _sandboxes_ are a separate
Vercel product (Vercel Sandbox), driven over Vercel's API with a token. The
DevStation server on Netlify creates, wakes, snapshots and deletes them
(`src/lib/orchestrator/sandbox.server.ts`). Each sandbox starts the agent server
and is reached over HTTPS on its own `*.vercel.run` address.

All it needs is a Vercel account with a token, a team ID and a project ID to
bill sandboxes to. That project can be an empty one; it does **not** need the
old Roots deployment, which can be deleted. Set:

```
SANDBOX_VERCEL_TOKEN=      # a Vercel access token for the team
SANDBOX_VERCEL_TEAM_ID=    # team_…
SANDBOX_VERCEL_PROJECT_ID= # prj_… (any project in that team)
```

Without these, the agent pages load, but a project cannot start. The health
check at `/api/agent/health` says which variable is missing.

**Alternative: a runner you host.** Set `AGENT_HOST=runner`, `RUNNER_URL` and
`RUNNER_TOKEN`, and run `services/runner` on a machine of your own (Docker with
gVisor; see `services/runner`). This removes Vercel completely, but you then
run and secure that machine yourself. Other microVM hosts (E2B, Fly Machines,
Daytona) would need a new adapter in `src/lib/orchestrator`. None is written.

## Supabase (a new project)

The agent's data starts empty in a new Supabase project. Nothing is copied from
the old Roots project.

1. Create a project at https://supabase.com.
2. Apply every file in `supabase/migrations`, in filename order. Either run
   `supabase link --project-ref <ref>` then `supabase db push`, or paste each
   file into the SQL editor in order. The migrations create the tables, the
   row-level security that keeps them server-only, and the public `sites`
   storage bucket used for published apps.
3. On Netlify, set `SUPABASE_URL` (the project URL) and
   `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → service*role, or a
   `sb_secret*…`key). Both are server-only. **Never** put them in a`VITE\_`
   variable.

Supabase Auth is not used: sign-in is DevStation's own accounts. You do not
need Supabase's email templates or SMTP.

## Environment variables (Netlify, Functions scope)

Required for the agent to run:

| Variable                                                                      | What it is                                                                  |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `SESSION_SECRET`                                                              | Already set for DevStation accounts. Also signs turn passes and relay jobs. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`                                   | The agent's Supabase project (above).                                       |
| `SANDBOX_VERCEL_TOKEN`, `SANDBOX_VERCEL_TEAM_ID`, `SANDBOX_VERCEL_PROJECT_ID` | Vercel Sandbox (above).                                                     |
| `FORTYTWO_API_KEY`                                                            | The free default model.                                                     |
| `CONNECTOR_KEY`                                                               | 64 hex characters; seals connected-account tokens (`openssl rand -hex 32`). |
| `CRON_SECRET`                                                                 | At least 16 characters; authorises the daily sweep.                         |
| `ADMIN_EMAILS`                                                                | Comma-separated emails that may open `/agent/admin/*`.                      |

Optional:

| Variable                                   | What it does                                                                                                                                                                                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`  | Premium models.                                                                                                                                                                                                                                                                                   |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | "Connect GitHub" (push, pull requests, import), the same OAuth app as the console's. Add `https://console.devstation.online/api/agent/oauth/github/callback` to its callback URLs, next to `/api/github/callback`. `GITHUB_OAUTH_CLIENT_ID`/`_SECRET` are read first, only to use a separate app. |
| `VERCEL_OAUTH_*`, `RAILWAY_OAUTH_*`        | Other connected accounts. Callbacks follow the same `/api/agent/oauth/<provider>/callback` pattern.                                                                                                                                                                                               |
| `AGENT_MODEL_RELAY`                        | `on` or `off` to override the relay's automatic choice.                                                                                                                                                                                                                                           |
| `AGENT_PAYMENTS_ENABLED`                   | `true` switches buying back on (also needs `STRIPE_*` or `PAYSTACK_*`).                                                                                                                                                                                                                           |
| `FREE_DAILY_USD`, `BILLING_MARKUP`         | The free allowance and the margin on premium calls.                                                                                                                                                                                                                                               |
| `SANDBOX_TIMEOUT_MINUTES`                  | How long a sandbox stays up after each message (default 45).                                                                                                                                                                                                                                      |
| `AGENT_HOST`, `RUNNER_URL`, `RUNNER_TOKEN` | Use a runner you host instead of Vercel Sandbox.                                                                                                                                                                                                                                                  |

Publishing uses the console's existing `NETLIFY_SITE_TOKEN`, so there is
nothing new to set for it.

## roots.devstation.online, and every app's address

`devstation.online` is on **Netlify DNS**, and its wildcard record
(`*.devstation.online`) already points at this Netlify site, which serves a
certificate for any name under it. So every DevStation app has the same kind
of address, `<name>.devstation.online`, wherever it was published from: the
console, the marketplace, or the Coding Agent.

The edge function `netlify/edge-functions/app-hosts.ts` answers
`roots.<root domain>` with a 301 to `https://console.<root domain>/agent…`
(`/docs/*` goes to the docs site instead).

As of this change, one record still sends `roots` elsewhere: a `CNAME` for
`roots` inside **Netlify DNS** that points at Vercel (`…vercel-dns-017.com`).
Deleting the Vercel project does **not** remove it. To finish the move:

1. Delete `roots.devstation.online` (and `*.devstation.online`, if listed) from
   the old Vercel project's domains.
2. In Netlify: Domains → devstation.online → DNS records, delete the `roots`
   CNAME record that points at Vercel. The wildcard then covers `roots`.
3. Optional: add `roots.devstation.online` as a domain alias of this site
   (Domain management → Add a domain alias), so its certificate is a named one.

Names kept for DevStation itself (`roots`, `console`, `docs`, `hackathon`,
`ide`, `marketplace`, `showcase`, `agent`, QIE's product names and others: see
`RESERVED` in `src/lib/publish/sites.ts`) can never be published as apps, and
the alias list's clean-up never removes them. The Coding Agent checks names
against the same list, plus a few of its own.

## Publishing

The agent keeps its own hosting store (`src/lib/hosting`), because it publishes
images and builds of up to 80 MB. The console's own store holds text only, up
to 4 MB. The two stores share the `<name>.devstation.online` addresses:

- **Serving.** `src/lib/publish/serve.server.ts` answers an app's host from
  the console's store first. If the name is not there, it serves the agent's
  site (files from the `sites` bucket).
- **One owner per name.** The agent refuses a name the console has published
  for someone else, and the console refuses a name the agent holds
  (`src/lib/coding-agent/site-hosts.server.ts`, `src/routes/api.publish.ts`).
- **Addresses.** Publishing adds the app's hostname to the Netlify site's
  aliases. Unpublishing removes it. This uses the same list and cap as the
  console's apps (`src/lib/publish/app-host.server.ts`), and the list's
  clean-up keeps agent apps.
- **Showcase.** An agent app is recorded with the console's apps
  (`src/lib/coding-agent/showcase.server.ts`). The publish screen has a
  "List on the DevStation showcase" switch (on for a first publish). The app
  is listed under the wallet linked to the same DevStation account (the
  same email), with its .qie name. If no wallet is linked, it is listed under
  the account's name. Account-only apps are not counted on the wallet
  leaderboard. If a builder links a wallet later, their next publish moves
  the record to the wallet.
- **Custom domains** (an app at a domain of the user's own) used the Vercel
  API. On Netlify they are off and the publish screen says so.

## What has been tested, and what has not

Tested here:

- Type check, the whole unit suite (`bun test ./src ./bench ./services/runner/src`),
  and the Netlify-preset production build.
- The relay, end to end, against the built functions: the model route, the
  generated background function entry, polling, and a stand-in model server.
  Both the relayed and the streamed path return the same answer and usage.
  This ran on local disk instead of Netlify Blobs.
- Serving agent apps from the console's app hosts, name conflicts between the
  two stores, and keeping agent apps on the alias list (stand-ins for Supabase).

Not tested, because they need live accounts:

- A real Vercel Sandbox starting a project (needs the `SANDBOX_VERCEL_*` keys).
- The relay on Netlify itself: Blobs, the background function's 202, and its
  15-minute run.
- The scheduled sweep firing on Netlify.
- The migrations on a fresh Supabase project.
- GitHub and other OAuth connections (need the OAuth apps' callback URLs
  updated to the console).
- Publishing an agent app to a live `*.devstation.online` address (needs the
  `sites` bucket and `NETLIFY_SITE_TOKEN`).

After deploying, check `https://console.devstation.online/api/agent/health`
with `Authorization: Bearer $HEALTH_TOKEN` (set `HEALTH_TOKEN`, at least 16
characters). It lists each piece (database, sign-in, sandbox, models) and what
is missing. Without the token it answers only `ok`.
