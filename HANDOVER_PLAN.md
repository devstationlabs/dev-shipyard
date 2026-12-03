# DevStation: Delivery Plan

Updated 1 December 2026. Covers everything VortX has asked for so far:

- **S1–S16**: the agreed scope (Schedule A, as restated in VortX's scope message).
- **R1–R4**: the four requests after the walkthrough (marketplace publish, .qie
  names everywhere, a styled approval screen, a Remix plugin).
- **P1–P8**: VortX's priority list ("idea to a live app on QIE with real users
  in under 5 minutes").
- **U**: VortX's upgrade list (their Phase 1, targeted at ~3–4 weeks, and Phase 2).
- **H**: the handover at completion.
- **C1–C4**: VortX's comparison with Solana Playground (1 Dec): a calm first
  screen, guided AI tutorials, the instant wallet and approval screens live,
  and a "get paid" funnel into hackathons and bounties.

## Status (1 December)

| Phase | State |
| --- | --- |
| 0 Marketplace publish | Done, on main. Six paid listings need their files re-published (owner's key). |
| 1 .qie names | Done, on main. Since 1 Dec uses QIE's official default-name contracts (on the branch). |
| 2 Approval screen | Done, on main: DevStation screen for the built-in wallet, review step before MetaMask and QIE Wallet. |
| 3 Instant wallet | Done, on main. Automatic test QIE needs the faucet wallet funded and its key set on Netlify. |
| 3A First screen | Done (on the branch): start screen, guided sidebar, prefilled starters, DevStation contracts named on the review screen. |
| 7 QIE templates | Done (on the branch): Pay a .qie name, .qie name lookup, QUSDC payments, pay in QIE / receive QUSDC via QIEDEX. Trust-score check waits on QIE API access. |
| 8 Learn and test | Done (on the branch): four guided AI tutorials at /learn; function forms after every deploy (editor, templates, AI agent, tutorials); verification already automatic on all of them. QIE ID tutorials wait on Partner Portal keys; Roots deploys are in the other repository. |
| 9 Terminal and sharing | Done (on the branch): test, deploy, verify, share and import in the editor terminal (also as "devstation <command>"); share links; GitHub import; `build "<app>"` builds, deploys and previews a whole app from a sentence. |
| 10 Plugins | Done (on the branch): plugin manifest, sandboxed panels and SDK, official QIEDEX, QIELend, QIE ID and faucet plugins, install by URL, partner submissions, editor dock and terminal commands, review-screen names and AI context. |
| 11 Trust and readiness | Done (on the branch): zero counters hidden, showcase, leaderboard periods, durable daily caps on the AI, drip, sponsorship and publishing, /status and /api/status for monitoring. Hackathon 4 dates to be set when QIE publishes them. |
| 12 QIE domain | Code done (on the branch): every domain from configuration. Staging at devstation.qie.digital on hold; steps in DEPLOYMENT.md. |
| 13 Remix plugin | Done (on the branch): Remix IDE inside DevStation with the DevStation wallet as its wallet (tested end to end on QIE Testnet), and the QIE panel for Remix's own site at /remix-plugin. Directory listing PR and Remix's review still to do. |
| 15 Hackathons and bounties | Done (on the branch): events, joining, submitting from any deploy, on-chain checks for judges, scoring, winners, QUSDC/QIE payouts checked on chain. Organiser wallets go in HACKATHON_ORGANISERS. Hackathon 4 itself is created by QIE once it has dates and prizes. |
| 4–6, 14 | Not started. 4 and 6 need the Roots repository; 5 needs Partner Portal keys; 14 is the handover. |

Changes since 1 December, which the phase notes below predate:

- The console offers one wallet, the DevStation Wallet (instant or with a
  password); MetaMask and QIE Wallet are no longer offered there.
- The build runner (`services/runner`) is gone. It had no remaining caller:
  listing files, published apps and usage records are kept by the console in
  Netlify Blobs, and builds happen in Roots or in the live preview.
- Apps made in Roots live on Roots; the console's Apps page keeps apps cloned
  from the Marketplace or made with `build` in the editor's terminal.
- The Plugins page is called QIE Apps.
- The AI proxy meters tokens against daily budgets, and `SESSION_SECRET` is
  required on a deployment (DEPLOYMENT.md, "Before going live").

Two codebases are involved: **console + landing site** (this repository) and
**Roots**, the app builder at roots.devstation.online (a separate repository on
a different GitHub account). Phases marked *Roots* are mostly done there.

The order follows VortX's priorities, after the three fixes they asked for first.

---

## Phase 0: Marketplace publish works end to end (R1)

Target: 1–3 Dec · ~3 days

Cause found: production cannot reach the marketplace file service (the
"runner"); the live API returns exactly the demo's error.

- ~~Host the runner (`services/runner`), connect the console (`RUNNER_URL`, `RUNNER_TOKEN`).~~
  Resolved without it: the console stores listing files itself (Netlify
  Blobs), and the runner has since been removed.
- Test on Mainnet and Testnet: list, upload files, buy (QIE and QUSDC),
  download as buyer, withdraw as creator.
- Errors that say which step failed and what to do.

## Phase 1: .qie names wherever a wallet appears (R2)

Target: 3–5 Dec · ~3 days

- Find why the name is missing on the builder dashboard, using VortX's wallet
  (likely QIE's free auto-generated names being hidden on purpose, or a name
  received by transfer); agree which names should show.
- One shared address component showing the .qie name everywhere: header,
  dashboard, leaderboard, overview, marketplace, projects, explorer, Routebook.
- Batched, cached lookups.

## Phase 2: Styled transaction approval screen (R3)

Target: 5–9 Dec · ~3 days

- Replace the browser pop-up with a DevStation screen: network (in colour),
  contract name and verified status, function, amount, gas and fee in QIE,
  warnings for token approvals; the same for message signatures.
- A DevStation review step before MetaMask's or QIE Wallet's own pop-up.

**→ R1–R3 ready for review on Wednesday 9 December.**

---

## Phase 3: Instant funded test wallet, no sign-up (S1, S13, P1, U)

~2 days

- One click creates a browser wallet on QIE Testnet and funds it with test QIE
  automatically: no faucet page, no extension (a rate-limited drip from a
  DevStation testnet wallet, funded with the test QIE VortX is sending).
- QIE Wallet stays the route for mainnet; MetaMask still supported (S13 is
  already live, retested here).

## Phase 3A: A calm first screen (C1)

~2 days · done

- First visit opens one screen, "What do you want to do?": **try a starter**
  (a token, an NFT, a payment app, each one click to deploy on testnet),
  **follow a tutorial** (Phase 8), **build an app from an idea** (Roots),
  **open or import a contract**.
- A beginner sidebar with four items (Start, Build, My projects, Earn); the
  full developer console stays one click away and is remembered per browser.
- The instant wallet is offered on this screen, not hidden in the wallet menu.

## Phase 4: Idea to live app, nothing technical to think about (S2, P2) · *Roots*

~4 days

- Plain English in, contract plus a ready website out, on a live link, with one
  Deploy button.
- **No wallets, gas or compiling to think about**: Roots creates and funds the
  wallet behind the scenes, sponsors testnet gas, and hides compilation.
- No email sign-in needed to start building.

## Phase 5: Sign in with QIE ID and payments for every app's users (S3, P3, U)

~3 days · depends on QIE's sandbox

- Generated apps come with Sign in with QIE ID and QIE payments already wired,
  so **their own users** can sign up and pay from day one.
- Sign in with QIE ID in DevStation itself.
- QIE ID stays mainnet-only: QIE confirmed it is not deployed on testnet,
  so names are resolved on mainnet whatever network is selected (done).
- RPCs: QIE's official order is in place, with failover (done 1 Dec).

## Phase 6: Mainnet switch and per-app dashboard (S4, S5, P4, P5) · *Roots*

~3 days

- One switch from Testnet to Mainnet, paid through QIE Wallet.
- A simple dashboard per app: signups, payments, transactions.

## Phase 7: QIE-only, one-click templates (S6, P6, U)

~3 days · QIEDEX addresses received from QIE (mainnet only; no testnet deployment)

- .qie name payments, **.qie name lookups**, trust-score checks, QUSDC
  payments, a QIEDEX swap. Each deployable in one click.
- Done 1 Dec: QieNamePay, QieNameLookup, QusdcPayments, QieToQusdcPayments
  (QIE in, QUSDC out through QIEDEX). Tested in an EVM and against QIE's live
  mainnet contracts (a simulated QIEDEX payment delivered the quoted QUSDC).
  Mainnet-only, with every QIE address pre-filled. **Trust-score check:
  waiting on QIE** (no public trust-score contract or API).

## Phase 8: Learn and test (S7, S8, S9, U)

~4 days

- **Guided AI tutorials (agreement item 7, C2)**, Solana Playground style:
  short cards ("10 min · 4 steps"), the AI explains the code line by line
  beside the editor, a quick check question after each step, and the step
  only completes when the code compiles or the deploy succeeds. First set:
  first contract, own token, escrow, Sign in with QIE ID, accepting a payment
  with QIE ID. Moved up: next after Phase 3A.
- Done 1 Dec: /learn with four tutorials (first contract, own token, escrow,
  order payments), 4 steps each, checked against the compiled ABI, a question
  per step, AI line-by-line explanations (tested against the live model) and a
  deploy step on QIE Testnet. The two QIE ID tutorials follow once QIE's
  sign-in sandbox (Partner Portal keys) is available.
- Auto test panel after **every** deploy (template, editor, AI agent, app
  builder): every function as a form, readable results, decoded transactions.
- Verification runs **automatically after every deploy**, on both networks
  (already one-click on the deploy screen; extended to the other paths).

## Phase 9: Browser terminal and sharing (S10, S11, U)

~3 days

- Terminal runs `test`, `deploy` and `verify` with the DevStation CLI's
  command names.
- Share and fork links: **one link opens a project ready to run**; import
  from GitHub.
- Done 1 Dec: the CLI itself has no test/deploy/verify commands (it is the
  coding agent), so the terminal adds them and accepts a "devstation" prefix.
  test runs the contract in an in-browser EVM; deploy and verify use the
  wallet review screen and the explorer; share stores a content-addressed
  snapshot and the link opens a copy in its own folder; import takes public
  GitHub repositories, folders or files.
- Added 1 Dec: `build "<app>"` in the terminal builds a whole app. The AI
  writes the contract (compiler errors go back to it), it runs in the
  in-browser EVM, deploys on testnet through the review screen, and the App
  Builder generates and tailors the web app, which is saved to My Apps,
  written into the editor and previewed; `preview` and `publish` follow.

## Phase 10: Plugin system (S12)

~3 days

- Partners add tools (QIEDEX, QIELend, QIE ID, faucet) without changing core
  code: a plugin manifest, a registry, and sandboxed loading.
- Done 1 Dec: a checked JSON manifest; panels run in sandboxed frames (no
  same-origin) and reach DevStation only through a permission-checked bridge
  and a dependency-free SDK (public/plugins/sdk.js): read QIE, send contract
  calls through the review screen, add files under plugins/<id>/, terminal
  commands, the testnet drip. Four official plugins built on that same API:
  QIEDEX (live quotes, swaps, router interface), QIELend (rates, positions,
  supply/withdraw/borrow/repay, interfaces; addresses read from QIELend's app
  and checked on chain), QIE ID (name to address and back) and the faucet.
  Official plugins name QIE's contracts on the review screen and give the AI
  their integration notes. Anyone can add a plugin by manifest URL (marked
  Unreviewed, permissions chosen on install, "Add to DevStation" links);
  partners submit for listing (POST /api/plugins). Plugins page, editor dock,
  `plugins` and `<plugin> <command>` in the terminal, docs at /docs/plugins,
  and an example plugin to copy.

## Phase 11: Trust, proof and Hackathon 4 readiness (S14, S15, P7, P8, U)

~3 days

- Every zero counter replaced with real usage or hidden, across all pages.
- "Audited" stays off AI-generated code (already done; rechecked).
- A showcase of live apps **and of builders**; a hackathon leaderboard.
- Ready to be listed as QIE's official hackathon IDE: capacity and abuse
  limits on the faucet drip, sponsored gas and the AI, plus monitoring.
- Done 1 Dec:
  - Zero counters hidden everywhere (dashboard tiles and tabs, overview,
    listing stats, card icons, label stats); a new wallet sees "Nothing built
    yet" instead of a wall of zeros. "Audited" appears on no AI code, and the
    AI prompts now forbid calling its code audited.
  - Published apps and marketplace clones/downloads are recorded by the
    console itself (Netlify Blobs), so the leaderboard no longer shows
    "Missing: Apps, Clones" when the runner (since removed) is unreachable.
  - Showcase (/showcase): live apps their owners chose to show (toggle on the
    app page) and the top builders across both networks.
  - Leaderboard periods: all time, 30 days, 7 days, and the hackathon once
    its dates are set in src/lib/hackathons.ts (Hackathon 4's are not public
    yet).
  - Durable daily capacity for the AI, the drip, gas sponsorship and
    publishing: global, per wallet and per IP, shared by every function
    instance (compare-and-swap on Netlify Blobs). Caps can be changed with
    USAGE_CAP_<SERVICE>_<GLOBAL|WALLET|IP> env vars.
  - Monitoring: /status page and GET /api/status (?strict=1 answers 503 when
    a service is down, low or used up, for an uptime monitor).

## Phase 15: Hackathons and bounties, the "get paid" loop (C4)

~6 days · after Phase 11

A hackathon and bounty hub inside DevStation, in the spirit of DoraHacks or
Devpost, so "deployed" leads straight to "submitted":

- **Hackathons**: a page per event (QIE Hackathon 4 first: tracks, USDT prizes,
  dates, rules), registration with the wallet, team or solo.
- **Bounties and grants**: QIE and partner tasks with a reward, a deadline and
  acceptance criteria.
- **Submit from the deploy screen**: "Submit to Hackathon 4" or "Submit to a
  bounty" on every successful deploy; the submission carries the verified
  contract, the live app link, the repository and a short description.
- **Judging**: organiser view with every submission, its on-chain proof
  (verified source, real transactions), scoring, and winners published.
- **Payouts**: winners recorded on the page; QUSDC payouts on QIE where the
  organiser pays on chain (USDT prizes are paid by QIE outside DevStation).
- Organisers (QIE, VortX) create events without code.

Built (1 Dec):
- /hackathons lists hackathons and bounties (open first); each event has a
  page with dates, networks, prizes, tracks, rules or acceptance criteria,
  winners and, once submissions close, every entry.
- Organisers (wallets on HACKATHON_ORGANISERS) create events at
  /hackathons/new: draft or published, Testnet and/or Mainnet, tracks,
  prizes in QUSDC, QIE or USDT, more organisers, judges.
- Builders join and submit with one signature (no gas): contract, description,
  live app, code, video, team. "Submit to a hackathon" on the Contract
  Editor's deploy result, Remix IDE's activity list and Projects carries the
  contract over. One entry per wallet, editable until the deadline.
- Judging (/hackathons/<id>/judge) shows each entry's checks from QIE's RPC
  and explorer (contract on chain, source verified, deployed by the team,
  transactions), 0–10 scores with notes, ranked by average.
- Organisers pick winners (private until published, published only after the
  deadline) and pay QIE or QUSDC from their wallet through DevStation's
  approval screen, or paste a payment made elsewhere; a payout is recorded
  only after the server checks it on chain (succeeded, from the organiser,
  at least the prize, to the winner). USDT prizes are shown as paid by QIE.
- Who sees what: drafts only organisers; entries judges now and everyone
  after the deadline; scores only judges; the joined list only organisers.
  The acting wallet is always the signed-in one, never one in the request.
- Tested: 18 unit/API tests; a browser run with two wallets on a production
  build (create, join, submit from a deploy link, judge, publish, pay 0.01
  test QIE on QIE Testnet, public view on a phone): every step passed.

## Phase 12: Run on a QIE domain (H4)

~2 days

- `devstation.online` is hardcoded in about 30 places (including request
  security checks, GitHub sign-in and app publishing); move it all into
  configuration.
- Staging deployment at devstation.qie.digital for VortX to test before handover.
- Done 1 Dec (code): no domain is written into the code any more. Links,
  published-app addresses, docs examples, generated apps' credit, the share
  image and agent identity all come from VITE_ROOT_DOMAIN, VITE_PUBLIC_DOMAIN
  and VITE_APPS_DOMAIN (src/lib/site-hosts.ts). DEPLOYMENT.md, "Running on
  another domain", has the settings, DNS records and staging steps.
- Staging: on hold by choice. When wanted: a second Netlify project, its keys
  (testnet-only recommended), and QIE's CNAME for devstation.qie.digital.

## Phase 13: QIE plugin for Remix (R4, add-on, not in the agreed scope)

~5–7 days once agreed, plus Remix's review time

- Remix web plugin with QIE Testnet and Mainnet, deploy through MetaMask, QIE
  Wallet or a funded test wallet, one-click verification, links to DevStation;
  published under QIE's account.
- Done 1 Dec (on the branch): the plugin is a page DevStation serves at
  /remix-plugin, tested inside the real Remix (app.remix.live, Remix 2.6.17):
  it reads what Remix compiled, deploys on QIE Testnet or Mainnet with
  MetaMask, QIE Wallet or the instant test wallet (DevStation's review screen
  for every transaction), verifies the source on QIE's explorer from the exact
  compiler input (rebuilt from solc's metadata; recompiling it gives
  byte-identical bytecode), writes progress to Remix's terminal and links to
  DevStation. Only Remix's hosts may frame it or talk to it. Docs at
  /docs/remix; the profile for Remix's plugin directory is at
  /remix/profile.json. Still to do outside the code: a pull request to
  ethereum/remix-plugins-directory (under QIE's account, if QIE wants it
  listed there) and Remix's review.
- Remix inside DevStation, with the DevStation wallet (1 Dec): LaunchKit →
  Remix IDE (/launchkit/remix) is the full Remix IDE inside the console, and
  Remix's own Deploy & run uses the DevStation wallet ("Browser Extension →
  DevStation Wallet"). DevStation serves Remix from a second address of its own
  (production: ide.devstation.online, a Netlify domain alias of the site; set REMIX_IDE_ORIGIN and
  REMIX_IDE_PARENTS elsewhere) so Remix never shares an origin with the
  wallet's key; a script DevStation adds to Remix's page announces the wallet
  (EIP-6963) and relays every request to the console, which answers with the
  connected wallet: signing only after approval on DevStation's screen, QIE
  Testnet and Mainnet only, gas estimates padded for QIE, EVM target shanghai
  (QIE has no MCOPY), an unfundable send stopped before approval. Transactions
  show in an activity list and deployments are saved to Projects. Tested end
  to end on a production build with two real origins: deploy approved in
  DevStation, mined on QIE Testnet (block 10,091,340), print() called from
  Remix returned "Hello World!". Also fixed in the DevStation wallet: JSON-RPC
  transactions (type 0x2, hex values, as Remix and ethers send them) were
  passed to viem unconverted and refused.
  Completed against the integration spec (1 Dec, later): loading and failure
  states with a reload, a ready handshake between Remix and the console (a
  dropped bridge is reported, and an unanswered request fails as
  "disconnected" instead of hanging), balance / disconnect / wallet link in
  the toolbar, Mainnet shown in warning colour, block and gas in the
  activity list with QIE explorer links, Remix's own verifier preset to
  QIE's Blockscout explorers, and probable function names on the approval
  screen for calls DevStation has no ABI for. Full browser test against a
  production build with two origins: 34 of 34 checks (deploy, reject with
  nothing broadcast, write and read from Remix, network switch both ways,
  reload, disconnect, no key in any cross-frame message).

## Phase 14: Recording and handover (S16, H)

~3 days

- The 5-minute idea-to-live-app recording, timed to prove "under 5 minutes".
- Source: this repository (console + landing) and Roots (needs its account
  owner to transfer it) into VortX's GitHub.
- Domains, hosting, database and user data moved to VortX; all API keys and
  third-party accounts handed over or reissued.
- **Onchain admin**: transfer ownership of the Label Registry and Marketplace.
  The Marketplace's fee wallet (`treasury`) is fixed forever in the deployed
  contract, so it must be redeployed with VortX's wallet and listings migrated.
- Deployment docs for devstation.qie.digital; IP assigned to VortX Capital;
  two weeks of support.

---

## Needs a decision from VortX

1. **"Any EVM chain"**: the upgrade list says the easiest place to build on
   any EVM chain, but the agreed scope and the rest of their messages are
   QIE-only, and other chains were removed at their direction. Not planned
   unless they confirm it.
2. **Payment terms**: the scope message says $5k "once the scope below is
   complete and handed over", while the signed agreement pays in three
   milestones ($1k after the walkthrough). Confirm the agreement's milestones
   still apply.
3. **Hackathon 4 date**: decides whether phases are reordered, and whether
   Phase 15 (the hackathon hub) has to be ready for it.
4. **Hackathon hub scope**: Phase 15 assumes DevStation hosts the event pages,
   submissions and judging (DoraHacks/Devpost style). Confirm, or keep it to a
   "submit to Hackathon 4" link into QIE's own hackathon page.

## Depends on QIE (clause 5)

Received 1 Dec from QIE (Juan): the official RPC order, QIE ID contracts and
public API, QIEDEX addresses (mainnet only), and an offer of more test QIE.
Still needed: **test QIE for DevStation's faucet wallet** (the instant wallet
drips 1 test QIE per new wallet; QIE's own faucet gives 2 a day), and a Sign in
with QIE ID sandbox (Partner Portal keys). QIE ID on testnet is not coming:
names stay on mainnet. Any delay extends the timeline.

## Owner action: redeploy the testnet ProjectRegistry and ContractLabelRegistry

Both testnet registries, the ProjectRegistry (0x75d7…a27b) and the
ContractLabelRegistry (0x1772…4748), were compiled for an EVM with MCOPY,
which QIE does not have. Each one's bytecode holds one MCOPY (checked 2 Dec,
skipping PUSH data). Any call that reaches it reverts with "invalid opcode
0x5e": the ProjectRegistry's `getDeployments`, and the LabelRegistry's
string-returning label views. Writes still work.

The app works around this. It rebuilds each wallet's deployments, and testnet's
labels, from their transactions, so Projects, profiles, the leaderboard and
Routebook keep working. That leans on the explorer.

The owner should redeploy both for shanghai. The compile script already
targets it, and a test fails if any artifact contains MCOPY. Then set
`VITE_PROJECT_REGISTRY_ADDRESS_TESTNET` and
`VITE_LABEL_REGISTRY_ADDRESS_TESTNET`.

The testnet marketplace and every Mainnet contract have no MCOPY. The exact
commands, and the other owner actions from the 2 December on-chain audit, are
in [docs/OWNER_ACTIONS.md](docs/OWNER_ACTIONS.md):

- testnet listings #1 and #2;
- Mainnet listings #9 and #10;
- per-deploy pricing;
- label overwrites;
- `autoLabeler`.

## Timeline

Phases 0–3: done. Phases 3A–15 add up to about **45 working days**
(about 9 weeks; about 39, or 8 weeks, without Remix), well beyond the agreement's 3 weeks.
VortX's own upgrade list targets ~3–4 weeks for their first phase alone, so
they already expect longer. Agree a revised timeline in writing (clause 14).
