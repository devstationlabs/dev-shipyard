# DevStation: Delivery Plan in 15 Phases

Updated 30 November 2026. Covers everything VortX has asked for so far:

- **S1–S16**: the agreed scope (Schedule A, as restated in VortX's scope message).
- **R1–R4**: the four requests after the walkthrough (marketplace publish, .qie
  names everywhere, a styled approval screen, a Remix plugin).
- **P1–P8**: VortX's priority list ("idea to a live app on QIE with real users
  in under 5 minutes").
- **U**: VortX's upgrade list (their Phase 1, targeted at ~3–4 weeks, and Phase 2).
- **H**: the handover at completion.

Two codebases are involved: **console + landing site** (this repository) and
**Roots**, the app builder at roots.devstation.online (a separate repository on
a different GitHub account). Phases marked *Roots* are mostly done there.

The order follows VortX's priorities, after the three fixes they asked for first.

---

## Phase 0: Marketplace publish works end to end (R1)

Target: 1–3 Dec · ~3 days

Cause found: production cannot reach the marketplace file service (the
"runner"); the live API returns exactly the demo's error.

- Host the runner (`services/runner`), connect the console (`RUNNER_URL`, `RUNNER_TOKEN`).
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
- **QIE ID on testnet**: today names are read from Mainnet only; add testnet
  names once VortX provides them.
- Switch to VortX's stable RPC (a settings change; the code already supports it).

## Phase 6: Mainnet switch and per-app dashboard (S4, S5, P4, P5) · *Roots*

~3 days

- One switch from Testnet to Mainnet, paid through QIE Wallet.
- A simple dashboard per app: signups, payments, transactions.

## Phase 7: QIE-only, one-click templates (S6, P6, U)

~3 days · QIEDEX needs router addresses from QIE

- .qie name payments, **.qie name lookups**, trust-score checks, QUSDC
  payments, a QIEDEX swap. Each deployable in one click.

## Phase 8: Learn and test (S7, S8, S9, U)

~4 days

- Interactive tutorials in the editor that check each step: first contract,
  own token, escrow, Sign in with QIE ID, accepting a payment with QIE ID.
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

## Phase 10: Plugin system (S12)

~3 days

- Partners add tools (QIEDEX, QIELend, QIE ID, faucet) without changing core
  code: a plugin manifest, a registry, and sandboxed loading.

## Phase 11: Trust, proof and Hackathon 4 readiness (S14, S15, P7, P8, U)

~3 days

- Every zero counter replaced with real usage or hidden, across all pages.
- "Audited" stays off AI-generated code (already done; rechecked).
- A showcase of live apps **and of builders**; a hackathon leaderboard.
- Ready to be listed as QIE's official hackathon IDE: capacity and abuse
  limits on the faucet drip, sponsored gas and the AI, plus monitoring.

## Phase 12: Run on a QIE domain (H4)

~2 days

- `devstation.online` is hardcoded in about 30 places (including request
  security checks, GitHub sign-in and app publishing); move it all into
  configuration.
- Staging deployment at devstation.qie.digital for VortX to test before handover.

## Phase 13: QIE plugin for Remix (R4, add-on, not in the agreed scope)

~5–7 days once agreed, plus Remix's review time

- Remix web plugin with QIE Testnet and Mainnet, deploy through MetaMask, QIE
  Wallet or a funded test wallet, one-click verification, links to DevStation;
  published under QIE's account.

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
3. **Hackathon 4 date**: decides whether phases are reordered.

## Depends on QIE (clause 5)

Test QIE (promised today), a stable RPC, testnet QIE ID names, a Sign in with
QIE ID sandbox, QIEDEX router addresses. Any delay extends the timeline.

## Timeline

Phases 0–2: by **9 December**. Phases 3–14 add up to about **39 working days**
(about 8 weeks; about 33, or 7 weeks, without Remix), well beyond the agreement's 3 weeks.
VortX's own upgrade list targets ~3–4 weeks for their first phase alone, so
they already expect longer. Agree a revised timeline in writing (clause 14).
