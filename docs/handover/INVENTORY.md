# Schedule B: inventory and migration plan

Everything DevStation runs on, who holds it now, and how it moves to QIE
(QIBlockchain on GitHub, QIE's accounts, and `devstation.qie.digital`).

This file names keys and accounts but holds **no secret values**. Keys are
handed over in person or through a password manager share, never in a
document, chat or email. Where a key cannot be handed over safely, it is
reissued under QIE's account and the old one revoked.

Fill in the `…` cells before sending.

## 1. Source code

| Repository                                       | Holds                                                               | Where now                       | Action                                                                                                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `devstationlabs/dev-shipyard`                    | Console, landing site, docs, hackathon app, CLI, contracts, plugins | GitHub, DevStation Labs account | Add the **QIBlockchain** organisation as **admin** (Settings → Collaborators and teams → Add teams/people → Role: Admin). Then transfer the repository to QIBlockchain, or keep it here with QIE as admin, whichever QIE prefers |
| Roots (`…/…`)                                    | App builder at roots.devstation.online                              | GitHub, another account         | The account owner adds QIBlockchain as admin, then transfers it                                                                                                                                                                  |
| Any other repo under the DevStation Labs account | …                                                                   | …                               | Same: QIBlockchain as admin on every repository                                                                                                                                                                                  |

After the transfer or the visibility change:

1. Set `VITE_SOURCE_REPO=QIBlockchain/<name>` on the Netlify site and redeploy.
   Every source link, the docs and `/install.sh` follow it.
2. Make the repository public (or keep the CLI release assets public), then
   push the first tag: `git tag v0.1.0 && git push origin v0.1.0`. The
   **Release CLI** workflow builds the five binaries and their checksums and
   publishes the release. Until a release exists, `curl -fsSL
https://console.devstation.online/install.sh | sh` stops with a message
   that names the missing release.
3. GitHub redirects the old URL after a transfer, but update any bookmarks.

## 2. Domains and DNS

| Domain                        | Serves                                                        | Hosted on                | Registrar / DNS |
| ----------------------------- | ------------------------------------------------------------- | ------------------------ | --------------- |
| `devstation.online`           | Landing site                                                  | Netlify                  | …               |
| `console.devstation.online`   | Console (IDE, marketplace, dashboard)                         | Netlify                  | …               |
| `docs.devstation.online`      | Docs                                                          | Netlify                  | …               |
| `hackathon.devstation.online` | Hackathon app                                                 | Netlify                  | …               |
| `ide.devstation.online`       | Remix IDE host (redirects into the console)                   | Netlify                  | …               |
| `*.devstation.online`         | Published apps (each added as a Netlify alias by the console) | Netlify                  | …               |
| `roots.devstation.online`     | Roots                                                         | Vercel (another account) | …               |

All four main hosts and the published apps are one Netlify site; the host
decides what it serves (`src/lib/site-hosts.ts`).

## 3. Hosting

| Service        | Account / project                                                                                                                                             | Holds                                                                        | Action                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Netlify        | Team on the DevStation Labs account; site **devstation-labs-app**                                                                                             | Console build, functions, env vars, **Netlify Blobs** (all app data, see §4) | Transfer the site to QIE's Netlify team (Site configuration → Transfer site), or add QIE as team owner first |
| Vercel         | DevStation team: projects `devstationlabs` (an older copy of the console at a `vercel.app` address, no custom domain), `casa-preview`, `devstation-sandboxes` | Not used by the live console                                                 | Confirm with QIE whether to delete or transfer                                                               |
| Vercel (Roots) | Another account                                                                                                                                               | Roots                                                                        | Transfer with the Roots repository                                                                           |

## 4. Data

| Store                               | Holds                                                                                                                                                                                                | Action                                                                                                                                                          |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Netlify Blobs (on the Netlify site) | Hackathon accounts, projects, submissions, builds and payout QIE IDs; marketplace listing files; published apps; share snapshots; usage quotas; the sponsor and drip send ledger; plugin submissions | Moves with the Netlify site. To move to a new site instead, copy every Blobs store (`netlify blobs:list` / `blobs:get`, or a short script) before switching DNS |
| On-chain (QIE Mainnet and Testnet)  | Marketplace listings and purchases, contract labels, deployments                                                                                                                                     | Stays on chain; see §6 for ownership                                                                                                                            |
| Supabase project "devstation"       | Not used by this repository's code                                                                                                                                                                   | Confirm what uses it (possibly Roots). Transfer to QIE's Supabase organisation or delete. The "plote" project is unrelated to DevStation                        |

Hackathon accounts include email addresses and, for Hackathon 4, the payout
QIE ID and wallet of each build. Moving them is a transfer of personal data:
QIE becomes responsible for it. Update the hackathon terms and privacy
text (`src/routes/hackathons.terms.tsx`) to name QIE before switching over.

## 5. Third-party accounts and keys

Env var **names** only. All are set on the Netlify site unless noted.

| Service                         | Used for                                                 | Env vars                                                                   | Action                                                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fortytwo                        | Default AI model (console AI, tutorials, `build`)        | `FORTYTWO_API_KEY`, `FORTYTWO_ENDPOINT`, `FORTYTWO_MODEL`                  | Reissue under QIE's account                                                                                                                                            |
| OpenRouter / Anthropic / OpenAI | Alternative AI providers (optional)                      | `AI_API_KEY` (OpenRouter), `AI_MODEL`, `ANTHROPIC_*`, `OPENAI_EMBED_MODEL` | Reissue if used; set a spend cap (OWNER_ACTIONS §7)                                                                                                                    |
| Voyage                          | Embeddings for code search (optional)                    | `VOYAGE_API_KEY`, `VOYAGE_MODEL`                                           | Reissue if used                                                                                                                                                        |
| Resend                          | Hackathon emails (sign-in codes, invites, notifications) | `RESEND_API_KEY`, `MAIL_FROM`                                              | Reissue; verify QIE's sending domain in Resend and change `MAIL_FROM`                                                                                                  |
| GitHub OAuth app                | "Connect GitHub" in the console and in Roots             | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_SESSION_SECRET`        | Create a new OAuth app under QIBlockchain with callbacks `https://console.<domain>/api/github/callback` and `https://console.<domain>/api/agent/oauth/github/callback` |
| GitHub token                    | Server-side GitHub calls (optional)                      | `GITHUB_TOKEN`                                                             | Reissue under QIBlockchain                                                                                                                                             |
| Netlify API                     | Adding published-app domain aliases                      | `NETLIFY_SITE_TOKEN`                                                       | Reissue under QIE's Netlify account                                                                                                                                    |
| Sessions                        | Signs session cookies                                    | `SESSION_SECRET`                                                           | Generate a new one on the new site (signs everyone out once)                                                                                                           |
| Hackathon admins                | Who can judge featured hackathons                        | `HACKATHON_ORGANISERS`                                                     | Replace with QIE's admin emails                                                                                                                                        |
| Usage caps                      | Daily limits for AI, drip, sponsorship, publishing       | `USAGE_CAP_*`, `AI_TOKENS_*`, `SPONSOR_DAILY_BUDGET_QIE`, `TESTNET_DRIP_*` | Copy values as they are                                                                                                                                                |
| Public build settings           | Domains, chain, contracts, RPCs, source repo             | `VITE_*` (see `.env.example`)                                              | No secrets; never put a key in a `VITE_` variable                                                                                                                      |

## 6. Wallets and on-chain roles

Public addresses only. Private keys are never written down here.

| Wallet                       | Role                                                                                                                                   | Address                                      | Action                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------- |
| Deployer / owner             | `owner` and `treasury` of DevStationMarketplace (mainnet and testnet), `owner` and `autoLabeler` of ContractLabelRegistry v3 (mainnet) | `0x598d38471923034972FABf42D8eaBc60AE32ebfd` | See below                                                  |
| Testnet label registry owner | `owner` of ContractLabelRegistry v1 (testnet)                                                                                          | `0x043E9c8812888766f9a6E6dC5ebCd76235736E14` | Redeploy (OWNER_ACTIONS §6)                                |
| Gas sponsor (mainnet)        | Pays gas for sponsored deploys                                                                                                         | `…` (`SPONSOR_PRIVATE_KEY`)                  | Withdraw the balance; QIE creates its own and sets the key |
| Testnet faucet               | Drips test QIE to new wallets                                                                                                          | `…` (`TESTNET_FAUCET_PRIVATE_KEY`)           | Same                                                       |

Contracts (from `docs/OWNER_ACTIONS.md`):

| Contract                 | Network | Address                                      |
| ------------------------ | ------- | -------------------------------------------- |
| DevStationMarketplace    | Mainnet | `0xeeae4de6198cbcc837240115e86554c6968ba51d` |
| DevStationMarketplace    | Testnet | `0xec783dbd04509faa96c7edbf26c681408201cd2f` |
| ContractLabelRegistry v3 | Mainnet | `0xb6075e4cad1f7e7e779e49dcf7df08949797ed81` |
| ContractLabelRegistry v1 | Testnet | `0x177294293e6e785a83e036a95de1697e3cc04748` |
| ProjectRegistry          | Testnet | `0x75d7b39bc827367c409e1a2bf805bd5f337ca27b` |

Moving ownership:

- **Marketplace `owner`**: two-step transfer. The deployer calls
  `transferOwnership(<QIE multisig>)`, then QIE's multisig calls
  `acceptOwnership()`.
- **Marketplace `treasury`** (the 5% fee wallet) is fixed in the deployed
  contract. To route fees to QIE, redeploy the marketplace with QIE's
  treasury, set `VITE_MARKETPLACE_ADDRESS_MAINNET` /
  `_TESTNET`, and re-publish the listings. Until then the deployer withdraws
  accrued fees and hands them over.
- **Label registry**: move `autoLabeler` with `setAutoLabeler`. The v3
  `owner` can only change by redeploying.

## 7. Licences

See [LICENSES.md](LICENSES.md): every runtime dependency and its licence
(MIT, MPL-2.0, ISC, Apache-2.0; no copyleft that binds the app's own code).

## 8. Migration plan to devstation.qie.digital

Order matters: nothing is switched off until the new home is checked.

1. **GitHub**: QIBlockchain added as admin on every repository (owner, today).
   Transfer when QIE confirms.
2. **Accounts**: QIE creates or names its Netlify team, Resend account, AI
   provider account and a QIE multisig for on-chain roles.
3. **Staging** at `devstation.qie.digital` (DEPLOYMENT.md, "Staging at
   devstation.qie.digital"):
   - a Netlify project from the repository under QIE's team;
   - `VITE_PUBLIC_DOMAIN=devstation.qie.digital`,
     `PUBLIC_ORIGINS=https://devstation.qie.digital`, a new `SESSION_SECRET`,
     the AI key and the testnet faucet key; no mainnet sponsor key yet;
   - QIE adds `devstation.qie.digital CNAME <project>.netlify.app`;
   - `/status` shows every configured service green.
4. **Keys**: reissue each key in §5 under QIE's accounts on the new site.
5. **Data**: transfer the Netlify site (Blobs move with it), or copy the
   Blobs stores into the new project.
6. **Domains**: choose the final layout. One host
   (`VITE_PUBLIC_DOMAIN=devstation.qie.digital`) or a root domain with
   `console.`, `docs.`, `hackathon.` and `*.` apps (`VITE_ROOT_DOMAIN`,
   `VITE_APPS_DOMAIN`). Point DNS, add the domains in Netlify, update the
   GitHub OAuth callback. Keep `devstation.online` redirecting for a while.
7. **On-chain**: transfer the marketplace `owner` to QIE's multisig; redeploy
   the marketplace with QIE's treasury if QIE wants the fees; move
   `autoLabeler`; set the new addresses and redeploy.
8. **Roots**: transfer its repository and Vercel project; set its RPC to
   `rpc5mainnet` and remove "audited" claims first (`ROOTS_FIX_PROMPT.md`).
9. **Release**: `VITE_SOURCE_REPO` set to the new repository, first CLI tag
   pushed, `/install.sh` checked.
10. **Close out**: revoke DevStation's old keys, remove DevStation Labs'
    access where QIE asks, and start the two weeks of support.
