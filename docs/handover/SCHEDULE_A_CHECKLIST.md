# Schedule A checklist

Status of each scope item, S1 to S16, with where to see it. The S codes are
the ones in `HANDOVER_PLAN.md`, which restates Schedule A. QIE's review called
the "audited" removal item #15. That matches S15 here.

Everything below runs on one DevStation deployment. The Coding Agent, built
as "Roots", is now part of the console at `/agent`, with the same sign-in and
the same QIE settings (`docs/integration/ROOTS.md`).

Status key:

- **Done**: live on DevStation.
- **Owner action**: needs the account owner (recording, transfers, settings).

Console: https://console.devstation.online · Coding Agent: https://console.devstation.online/agent ·
Docs: https://docs.devstation.online · Hackathons: https://hackathon.devstation.online

| #   | Scope item                                                               | Status                               | Where to see it                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Instant funded test wallet, no sign-up                                   | Done                                 | Console, first screen: "Create instant wallet". Test QIE arrives automatically. Code: `src/lib/web3/`, drip API `src/routes/api.testnet-drip.ts`                                                                                                                                                                                                           |
| S2  | Idea to live app, nothing technical to think about                       | Done                                 | Coding Agent (`/agent`): describe the app, it builds it, previews it and publishes it to `<name>.devstation.online`. Console: `build "<app>"` in the editor terminal. 5-minute recording: `MAINNET_PROOF.md` §3                                                                                                                                            |
| S3  | Sign in with QIE ID and payments for every app's users                   | Done: payments and QIE ID names      | Payment templates (S6). QIE ID names show for every wallet on mainnet (`src/lib/qie/names.server.ts`), and Hackathon 4 checks a QIE ID's KYC status with QIE's API (`src/lib/qie/kyc.ts`). Sign in with QIE ID itself is not part of this release                                                                                                          |
| S4  | One switch from Testnet to Mainnet                                       | Done                                 | Network switch at the foot of the console sidebar and on the Wallet page. Mainnet deploys go through the DevStation approval screen                                                                                                                                                                                                                        |
| S5  | A simple dashboard per app                                               | Done                                 | Coding Agent: each project's Preview, Code and Activity tabs, and its app page (`/launchkit/apps/<id>`). Console: builder dashboard at `/activity` (`/dashboard` redirects there)                                                                                                                                                                          |
| S6  | QIE-only one-click templates                                             | Done                                 | Templates: Pay a .qie name, .qie name lookup, QUSDC payments, pay in QIE and receive QUSDC through QIEDEX. A trust-score check is not part of this release                                                                                                                                                                                                 |
| S7  | Guided AI tutorials                                                      | Done                                 | Four tutorials at https://console.devstation.online/learn                                                                                                                                                                                                                                                                                                  |
| S8  | Test panel after every deploy                                            | Done                                 | Function forms after deploys from the editor, templates, AI agent and tutorials                                                                                                                                                                                                                                                                            |
| S9  | Automatic verification after every deploy                                | Done                                 | Explorer verification runs after deploy on both networks                                                                                                                                                                                                                                                                                                   |
| S10 | Browser terminal: test, deploy, verify                                   | Done                                 | Editor terminal; `devstation <command>` also accepted                                                                                                                                                                                                                                                                                                      |
| S11 | Share links and GitHub import                                            | Done                                 | `share` in the terminal; links open a copy. Import from GitHub in the console and the Coding Agent                                                                                                                                                                                                                                                         |
| S12 | Plugin system                                                            | Done                                 | QIE Apps page (`/launchkit/plugins`): QIEDEX, QIELend, QIE ID, faucet; install by manifest URL; docs at /docs/plugins. The wallet's "Swap for QIE" opens the QIEDEX app                                                                                                                                                                                    |
| S13 | Wallets                                                                  | Done                                 | DevStation Wallet (instant, password, or import a seed phrase) with its own approval screen, several accounts from one seed, and a Wallet page (`/wallet`): dollar balance, QIE tokens, NFTs, activity, QIE ID, send and receive. External wallets remain for generated apps and Remix                                                                     |
| S14 | Trust and proof: real numbers, showcase, leaderboard, limits, monitoring | Done                                 | No zero counters; `/showcase` (console and Coding Agent apps); leaderboard periods; daily caps; `/status` and `GET /api/status`                                                                                                                                                                                                                            |
| S15 | No "audited" claims; hackathon readiness                                 | Done                                 | No page calls generated code audited, and the AI instructions forbid it, in the console and the Coding Agent. Hackathon 3.0 marked ended with its payout text removed. Hackathon 4 (from 15 Jan 2027) set up with USDT prizes paid only to a KYC-verified QIE ID, checked on entry and again before a build can win. DevStation makes no automatic payouts |
| S16 | Recording and handover                                                   | Owner action: recording and transfer | Runbook: `MAINNET_PROOF.md`. Inventory and migration plan: `INVENTORY.md`. Licences: `LICENSES.md`                                                                                                                                                                                                                                                         |

## QIE's review (December): what changed

| Point raised                                                                        | Status                                            | Where                                                                                                                     |
| ----------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Roots default RPC is rpc1mainnet; use rpc5mainnet                                   | Fixed                                             | The Coding Agent now uses DevStation's QIE settings: rpc5mainnet first, rpc1 to rpc4 behind it (`src/lib/qie.ts`)         |
| "Audited" claims on Roots (headline, LaunchKit blurb, template copy)                | Fixed                                             | The Coding Agent's pages, templates and instructions (`src/lib/agent/system-prompt.ts`)                                   |
| `install.sh` points at a repository that 404s; footer points at another account     | Fixed                                             | `https://devstation.online/install.sh` and every source link point at the public repository `devstationlabs/dev-shipyard` |
| `/launchkit` and `/dashboard` return 404                                            | Fixed                                             | `/launchkit` redirects to `/launchkit/marketplace`, `/dashboard` to `/activity` (301)                                     |
| No sitemap                                                                          | Fixed                                             | `/sitemap.xml` and `/robots.txt` on every host, listing that host's pages                                                 |
| Live mainnet proof                                                                  | Owner action                                      | `MAINNET_PROOF.md`: listing, `.qie` ID on the dashboard, 5-minute recording, evidence table                               |
| Hackathon 3.0 closed; 10 Dec payout text                                            | Fixed                                             | 3.0 shows as ended; payout text and FAQ removed                                                                           |
| Hackathon 4: 15 Jan 2027, USDT, KYC'd QIE ID only, no automatic payouts             | Fixed                                             | `src/lib/hackathons/featured.ts`, `src/lib/qie/kyc.ts`, `src/routes/api.featured-builds.ts`                               |
| Schedule B: QIBlockchain as admin on all repos, inventory, licences, migration plan | Documents ready; GitHub change is an owner action | `INVENTORY.md`, `LICENSES.md`                                                                                             |

## How the Hackathon 4 KYC check works

A QIE ID passes only if all of these hold:

1. QIE's public API reports it verified:
   `GET https://sdk-live.qie.digital/api/v1/domains/public/verified/<name>.qie`
   returns `status: SUCCESS` and `data.verified: true`.
2. The wallet the API returns is a real address.
3. The name resolves forward on chain, through QIE's record stores, to the
   same wallet.

Anything else refuses, including timeouts and rate limits. The check runs when
a team adds its project, again when it changes the ID, and again when an admin
marks the build a winner. DevStation records where the prize goes; QIE pays it.
