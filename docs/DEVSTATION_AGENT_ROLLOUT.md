# DevStation Agent: audit, architecture, and rollout

Status: implementation branch. Production cutover requires the Supabase project, Privy credentials, provider configuration, and live acceptance checks.

## Repository audit

The application is a TanStack Start/React console deployed through Nitro on Netlify. Its existing backend is a separate runner service. The runner already contains a sandboxed coding orchestrator, a persistent workspace store, file operations, package and test execution, previews, and external publish handoffs. Existing QIE and BOT Chain deployment flows use browser wallets and the Solidity compiler worker. The CLI contains the same orchestrator core for local code work.

Before this change, `/overview` was a wallet-centered dashboard. `/launchkit/ai` had a Chat/Agent switch, `/launchkit/coding-agent` had another conversation and workspace, `/launchkit/app-builder` redirected to it, and editor AI remained another entry. The user had to choose a technical surface before describing their intent. Project and deployment views combined wallet, chain registry, and browser `localStorage` state. Coding workspaces persisted on the runner with a three-day TTL and a finite global workspace limit. The CLI kept separate local sessions. There was no account-backed project, conversation, or product analytics database.

The following capabilities were kept available: template marketplace, contract editor, compiler, wallet connectors, contract deployment and verification, QIE and BOT Chain configurations, explorer, runner sandbox, GitHub OAuth/publish tools, and local CLI. The old coding workspace is reachable through Account & Settings during migration. Its old URLs now lead into the primary Agent unless the legacy link is used.

## Target and current architecture

```
Web conversation ─┐
                  ├─ authenticated Agent API ─ intent plan ─ runner orchestrator ─ sandbox/tools
CLI account chat ─┘                         │                          │
                                           └─ PostgreSQL + private project snapshots
                                                projects, messages, sessions, deployments,
                                                wallets, events, and admin metrics
```

The intent planner uses the configured model with conversation history, project metadata, and a source manifest. Its structured output records the task kind, goal, project choice, relevant surfaces, wallet/deployment needs, questions, and steps. Schema and consistency checks reject plans that demand a preview without a frontend or a frontend for a deployment-only task. Questions and explanations answer in the conversation. Code tasks use the existing sandbox runner. A completed run saves filtered source files to a private Storage bucket; later runs restore them if the runner workspace has expired.

The original `/overview` ecosystem dashboard and console navigation were restored after review. Dashboard, Contract Editor, Routebook, Explorer, analytics, Marketplace, wallet panel, and network selector stay visible. The unified conversation is at `/agent`; the old AI and App Builder bookmarks lead there, while the legacy coding workspace remains available through Settings. Projects restore conversations and files. Files, work plan, tool events, preview, and deployment controls appear with task context. The account-backed Deployments page shows transaction, project, and verification links. The deployment control uses the existing compiler and wallet libraries; it prepares and reviews a contract, asks the user to authorize in their wallet, waits for the receipt, records only transactions from a verified linked wallet, and invokes the existing source verification UI. QIE Testnet is the default when the network is unspecified.

GitHub is a linked publishing resource in the account workspace. A signed-in account can complete the existing GitHub OAuth flow without first linking a wallet. The browser sees the account name but never the OAuth token. The user reviews a new private repository name and explicitly publishes saved project files. The new account path refuses an existing repository name so it cannot silently replace an existing tree. The legacy wallet-linked GitHub flow remains for existing users. Further GitHub operations, including pull requests against imported repositories, still require integration into the account workspace.

The Agent is now the console root and first sidebar item. The restored overview remains at `/overview`.

## Account and database

Privy supplies web login with Google, email OTP, and passkeys. The console offers passkey creation after sign-in and in Account Settings. A server-only bridge verifies the Privy token and links its DID one-to-one with the existing Supabase account UUID. It exchanges a single-use Supabase magic-link token entirely on the server to retain existing HttpOnly sessions, RLS, project ownership, and deployments. A second Privy DID cannot claim an already linked account. The CLI still uses Supabase email OTP during this staged migration. Wallets are linked by a short-lived signed challenge tied to the account and site. No private key or seed is requested or stored.

Migration `supabase/migrations/20260930074805_initial_devstation_core.sql` defines:

| Area | Tables |
| --- | --- |
| Identity | `profiles`, `wallets`, `developer_profiles`, `qie_identities`, `wallet_link_challenges`, `admin_users` |
| Work | `projects`, `project_members`, `project_files`, `conversations`, `messages`, `agent_sessions`, `tool_executions` |
| Outputs | `deployments`, `generated_apps`, `templates`, `template_usage` |
| Operations | `cli_sessions`, `usage_events`, `subscriptions`, `entitlements`, `notifications`, `acquisition_attribution` |

Privy is authoritative for web authentication. Supabase's `auth.users`, `auth.identities`, and `auth.sessions` retain application UUIDs and database sessions. `privy_identities` has RLS enabled, no browser grants, and one-to-one DID/user uniqueness. Browser roles have read access only where a policy permits it; trusted writes are server-side. Project membership checks use a private security-definer helper to avoid recursive RLS. `project-snapshots` is a private Storage bucket. Import and snapshot logic exclude common credential paths and content with obvious private key or token markers.

`admin_product_metrics()` checks `auth.uid()` against `admin_users` before returning actual counts. It reports users, DAU/WAU/MAU from recorded usage, projects, agent outcomes, recorded deployments, QIE/BOT activity, CLI users, templates, and acquisition source. Existing historical activity is not fabricated or automatically claimed.

## Migration and launch sequence

1. Create the DevStation Supabase project. Enable email Auth for the server session bridge and CLI OTP. Create a Privy app, enable Google, email, and passkeys, and allow the console, preview, and local origins.
2. Link the project with Supabase CLI and apply both migrations, including `20261001110000_privy_identity_bridge.sql`. Run database security advisors and test RLS against real sessions. Insert only reviewed administrator UUIDs into `public.admin_users`.
3. Set `VITE_PRIVY_APP_ID`, `PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` on Netlify. Set the runner and model secrets. Keep secret keys server-only.
4. Deploy to preview. Check Google, email, and passkey login; identity mapping; wallet linking; project isolation; runner connectivity; restoration; CLI login; deployment authorization; and admin access.
5. After the live acceptance matrix passes, promote the new console. Existing wallet-only deployments remain authoritative onchain. Users can link a wallet with a signature; historical records should be associated only after receipt/deployer verification. Retain the legacy workspace link for existing coding sessions until those users have exported or moved their work.

## Acceptance matrix and current limits

| Scenario | Implementation path | Live check required |
| --- | --- | --- |
| A. Nontechnical staking app | intent plan → project → sandbox files/tests → contextual preview → deployment preparation | Privy Google login, model output, runner and browser preview |
| B. Deploy contract to QIE Testnet | deployment plan with no frontend → compile/review → explicit wallet transaction → receipt/verification | real funded test wallet and QIE RPC |
| C. Explain contract | conversation answer with selected project source; no build | model answer against a real project |
| D. Fix claim button | existing project snapshot → runner inspection/edit/tests → preview if visual | project fixture and runner |
| E. QIE-20 token | contract intent without automatic application | model generation and compiler |
| F. Add vesting later | persisted conversation/source manifest → restored workspace | expiry/restart drill with Storage |
| G. Transaction and logs | recorded receipt read → ABI event decoding in conversation and Deployments technical details | real QIE/BOT transaction fixture |
| H. Same project in CLI | legacy email OTP login → `projects`/`use` → same `/api/agent-turn` endpoint | real Supabase credentials and CLI package; Privy CLI identity migration remains |

The branch still needs live Auth/provider/runner and chain tests. Google OAuth, email delivery, explorer verification, external publishing, and CLI email OTP cannot be validated from the repository alone. The Deployments page lets a signed-in user add a past contract deployment by network and transaction hash, optionally attaching a project. The server checks that the receipt is successful, created a contract, and was sent by a wallet verified for that account before recording it; it does not claim an address from user input alone. Bulk historical discovery and non-contract deployment import are not yet available. Team membership and subscription data have schema support but no management UI yet. The previous local CLI engine remains available for offline/local repositories; its local session store is separate from account conversations. The new agent has a repository creation handoff; imported-repository pull requests and automatic application hosting are not yet connected to the new account workspace.

Recorded contract deployments save the project's contract ABI for later event interpretation. The Deployments page exposes the receipt, transaction fields, and raw or decoded logs on request. The agent's logs result path reads the latest accessible recorded deployment or a specified recorded transaction hash. ABI metadata comes from the deployment client and is an interpretation aid; the chain receipt remains the source of truth.

Rollback is a Netlify deploy rollback to the prior build. The migration adds new tables and does not remove legacy browser or onchain records. Do not drop the new database or delete the private Storage bucket during rollback.

## Implementation verification on this branch

- The Supabase migration was applied to an isolated local PostgreSQL database. Owner, outsider, and viewer RLS checks passed; non-admin metrics access was denied; the atomic 40-turn hourly quota was exercised.
- `bun test ./src` passed 1,325 tests across 108 files when run with local subprocess and Docker access. Its first sandboxed run exposed an `EPERM` restriction in unrelated MCP subprocess tests; the same suite passed outside that restriction.
- `bun test ./services/runner/src` passed 124 tests. Five Docker-dependent runner tests were skipped by that suite's existing environment guard; the console suite exercised its own real-container checks.
- TypeScript checking and the `NITRO_PRESET=netlify` production build passed. The build reports existing dependency bundle warnings and large chunks; these are performance follow-up work, not build failures.

## Security and operational review

The account API verifies Supabase users on every protected request and checks project roles before trusted database writes or runner access. The client receives no database secret, runner credential, GitHub OAuth token, or project Storage credential. Wallet linking uses a short-lived challenge and wallet signature. Deployment history is recorded only after the network receipt is confirmed and its sender matches a linked wallet. Mainnet deployment requires a separate explicit checkbox and the wallet's transaction confirmation. Project snapshots and public imports filter common credential paths and obvious embedded credentials.

Limits remain: string filtering cannot prove a project contains no secret, so production should add a dedicated secret scanner and review GitHub exports before publication. EOA wallet signatures are supported; smart contract wallet linking needs an EIP-1271 path. The browser deployment form handles simple Solidity constructor types, with developer help needed for tuple and array arguments. Netlify serverless duration, runner availability, OAuth redirects, QIE/BOT RPC behavior, and verification still need live tests against the new Supabase project and production-like preview.
