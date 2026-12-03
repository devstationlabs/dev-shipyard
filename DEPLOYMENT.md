# Deployment & Network Reference

Hosting steps and the full per-chain network/registry configuration for
DevStation, split out of the [README](./README.md) so that stays focused on
what the app does. Come here for: deploying to Vercel/Netlify, every chain's
RPC/explorer/chain-id env vars, and the onchain registry addresses deployed
so far.

---

## Table of contents

- [Hosting](#hosting)
- [Before going live](#before-going-live)
- [Network configuration](#network-configuration)
- [Registry contract addresses](#registry-contract-addresses)
- [Contract source vs. what is deployed](#contract-source-vs-what-is-deployed)
- [Deploying registries to a new chain](#deploying-registries-to-a-new-chain)
- [Keys and on-chain roles](#keys-and-on-chain-roles)
- [Sponsored deploys (QIE mainnet)](#sponsored-deploys-qie-mainnet)
- [AI proxy setup](#ai-proxy-setup)
- [Remix IDE and hackathons](#remix-ide-and-hackathons)
- [Published apps](#published-apps)
- [Coding Agent](#coding-agent)
- [Running on another domain](#running-on-another-domain)

---

## Hosting

DevStation is a TanStack Start (Nitro) SSR app. `bun run build` auto-detects
the host from the environment (Vercel, Netlify) and falls back to the Vercel
preset otherwise.

```bash
bun run build      # production build (host-aware preset)
bun run preview    # preview the production build locally
```

Override the target explicitly with `NITRO_PRESET` (`vercel`, `netlify`,
`node-server`, `cloudflare-module`, `bun`) if a host's build environment
doesn't set the auto-detection variable it needs.

### Vercel

`vercel.json` pins the build/install commands and disables Vercel's framework
auto-detection (it would otherwise misidentify the TanStack/Vite setup):

```json
{
  "buildCommand": "bun run build",
  "installCommand": "bun install",
  "framework": null
}
```

### Netlify

`netlify.toml` points Netlify at the Nitro SSR function output and static
client, since the default `dist/`-only assumption 404s every route on this
setup:

- `[build]`: `command = "bun run build"`, `publish = "dist"`.
- `[build.environment]`: `NODE_OPTIONS=--max-old-space-size=8192` (this
  app's dependency graph, wagmi and Monaco among it, exceeds Node's default
  ~2 GB old-space heap during Nitro's final bundling step without this), `NITRO_PRESET=netlify` (pinned so a stray
  build command can't fall back to the wrong preset) and `BUN_VERSION`
  (the same Bun as CI; keep the two in step).
- `[functions]`: `directory = ".netlify/functions-internal"`,
  `node_bundler = "none"` (the Nitro bundle ships its own deps; don't let
  Netlify re-bundle them).
- A long-cache header for the console's hashed build files, which live
  under `/_ds/*` (not `/assets/`, so a published app's own `/assets/` never
  collides with them; `build.assetsDir` in `vite.config.ts`), and the
  security headers for static files (the same set
  `src/lib/security/frame-headers.ts` adds to rendered pages; a test keeps
  the report-only CSP identical in both).
- The Remix IDE's host rule (every path on `ide.<domain>` to the server) is
  in `public/_redirects`, not `netlify.toml`: Netlify reads that file first,
  and its catch-all would otherwise let static files answer.

**Required on the production site:** `SESSION_SECRET` (32+ random bytes),
see [Before going live](#before-going-live).

**Netlify Blobs** is the document store for usage quotas, the paying
wallets' send ledger, published apps and hackathons. It is available to
Netlify functions with no setup. Gas sponsorship, the testnet drip and the
QIE faucet fallback refuse to send when it is unavailable (they fail closed).

**Netlify scans the repository for secrets after every build** and fails the
deploy on a token-shaped string, even a fake one in a test. CI runs
`scripts/check-secrets.ts` first so that fails in a pull request instead;
build test fixtures from parts at runtime.

All client-readable env vars use the **`VITE_`** prefix: Vite inlines them
into the browser bundle at **build time**, so set them in the host dashboard
and **rebuild** (changing them at runtime has no effect).

---

## Before going live

The production site needs these on top of the variables below. Each one is
something a deploy does not do for you; `docs/OWNER_ACTIONS.md` has the
owner's full checklist.

- **`SESSION_SECRET`** (32+ random bytes, e.g. `openssl rand -base64 48`).
  It signs wallet grants, keys the hackathon and wallet email sign-in codes,
  and seals GitHub sessions. On a deployment it is required: without it,
  wallet sign-in, sign-in codes and grants (and so AI, publishing and gas
  sponsorship) are refused, with one line in the server log saying why.
  Locally a missing secret gets a per-process key and a warning.
- **A spend cap at the AI provider.** The daily token budgets below hold on
  DevStation's side; set a monthly limit (or a prepaid balance with
  auto-recharge off) on the provider account as well, so a bug or a leaked
  key cannot spend more than that. The key is Fortytwo's
  (`FORTYTWO_API_KEY`); if it is ever moved to OpenRouter, set the key's
  credit limit on OpenRouter.
- **Secrets scoped to the production deploy context.** In Netlify, give
  every secret (`SESSION_SECRET`, `FORTYTWO_API_KEY`, `SPONSOR_PRIVATE_KEY`,
  `TESTNET_FAUCET_PRIVATE_KEY`, `NETLIFY_SITE_TOKEN`, `RESEND_API_KEY`,
  `GITHUB_CLIENT_SECRET`) the **Production** deploy context only, not "All",
  so deploy previews and branch deploys, which build code from pull
  requests, never hold them. See `docs/OWNER_ACTIONS.md`.
- **`RESEND_API_KEY`** (and `MAIL_FROM` if the default sender is not
  yours), or nobody can register for the hackathon site (see [Remix IDE and hackathons](#remix-ide-and-hackathons)).
- **`NETLIFY_SITE_TOKEN`**, or published apps are stored but never open (see
  [Published apps](#published-apps)).

---

## Network configuration

Defaults match QIE's own docs (confirmed live via direct RPC calls), so these
are only needed to override an endpoint.

| Network | RPC var                | Explorer var                | Chain ID                                     |
| ------- | ---------------------- | --------------------------- | -------------------------------------------- |
| Testnet | `VITE_QIE_TESTNET_RPC` | `VITE_QIE_TESTNET_EXPLORER` | `1983` (fixed)                               |
| Mainnet | `VITE_QIE_MAINNET_RPC` | `VITE_QIE_MAINNET_EXPLORER` | `1990`, override `VITE_QIE_MAINNET_CHAIN_ID` |

Extras:

| Variable                                                    | Purpose                                                                                                   |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `VITE_QIE_DEX_URL`                                          | "Get QIE for gas" link (default `https://www.swap.dex.qie.digital/swap`)                                  |
| `VITE_QUSDC_ADDRESS_MAINNET` / `VITE_QUSDC_ADDRESS_TESTNET` | QUSDC (QIE stablecoin) per network. Mainnet's is built in; testnet has none, so its balance stays hidden. |

### Explorer availability per chain

DevStation's built-in Explorer reads a chain's own Blockscout v2 API. Every
currently-active chain runs Blockscout:

| Chain | Explorer backend | DevStation Explorer                             |
| ----- | ---------------- | ----------------------------------------------- |
| QIE   | Blockscout       | Full dashboard (blocks, txs, addresses, tokens) |

Contract **verification** works on both QIE networks, through QIE's own
Blockscout explorer.

DevStation supports QIE only. BOT Chain was supported earlier and has been
removed: its networks, explorer routes, registries and sponsor wallet are no
longer wired in, and a browser that had it selected falls back to QIE Mainnet.

---

## Registry contract addresses

Four contracts back the app. Two dependency-free registries
(`contracts/ProjectRegistry.sol`, `contracts/ContractLabelRegistry.sol`) back
the Projects page and the Label Registry on both networks; two more
(`TemplateRegistry`, `DevStationMarketplace`, below) back the Marketplace on
mainnet. Each network is a **separate deployment**: addresses are not shared.
Configure the registries with `VITE_PROJECT_REGISTRY_ADDRESS_<NETWORK>` and
`VITE_LABEL_REGISTRY_ADDRESS_<NETWORK>` (`TESTNET` or `MAINNET`); the legacy
names without a suffix are still read as the testnet fallback.

| Chain | Network        | ProjectRegistry                              | ContractLabelRegistry                        |
| ----- | -------------- | -------------------------------------------- | -------------------------------------------- |
| QIE   | Testnet `1983` | `0x75d7b39bc827367c409e1a2bf805bd5f337ca27b` | `0x177294293e6e785a83e036a95de1697e3cc04748` |
| QIE   | Mainnet `1990` | `0x673e3d4d7f6043d0384e95ce0c110f09e09ec708` | `0xb6075e4cad1f7e7e779e49dcf7df08949797ed81` |

QIE mainnet was redeployed separately from testnet (a distinct deployer nonce
sequence), so the two networks now have **different** addresses, unlike the
earlier coincidental match. `src/lib/contracts.ts` now
carries a **separate default per network**, so leaving the mainnet vars unset
falls back to the correct mainnet pair rather than the testnet one. Setting
`VITE_PROJECT_REGISTRY_ADDRESS_MAINNET` / `VITE_LABEL_REGISTRY_ADDRESS_MAINNET`
is still supported for custom deployments.

If you do set them, **check the address actually holds contract code** -
a wrong value here fails silently. Production had
`VITE_PROJECT_REGISTRY_ADDRESS_MAINNET` pointed at a wallet (EOA) rather than
the registry, so Projects, Activity and the ecosystem stats on QIE mainnet
read a dead address with nothing surfacing an error.

**Which ContractLabelRegistry version is on QIE mainnet is not established
by this repository.** This document used to say the mainnet label registry
runs the "v2" source (where only `autoLabeler` may set `autoLabeled=true`),
but the code in `src/lib/api/chain.functions.ts` is written on the
assumption that the deployed registry has **no** access control on
`autoLabeled`, and nothing here records the bytecode that was deployed.
Whichever it is, the app does not rely on it: it no longer trusts the
on-chain `autoLabeled` flag, and shows a label as AUTO only when the
submitter is the contract's actual creator (read from the explorer) and that
(submitter, contract) pair has a matching `ProjectRegistry.recordDeployment`.
Everything else is shown as COMMUNITY. Comparing the deployed runtime code
against a compile of the v2 source would settle the question.

The marketplace contracts are deployed on QIE mainnet only:

| Contract              | QIE Mainnet `1990`                           | Env var                                  |
| --------------------- | -------------------------------------------- | ---------------------------------------- |
| TemplateRegistry      | `0xdfe2f883bab871fe128eedc05c954cf069e67302` | `VITE_TEMPLATE_REGISTRY_ADDRESS_MAINNET` |
| DevStationMarketplace | `0xeeae4de6198cbcc837240115e86554c6968ba51d` | `VITE_MARKETPLACE_ADDRESS_MAINNET`       |

When an address is unset for a network, DevStation falls back to local
history and hides the registry-backed UI (Projects, Label Registry, ecosystem
stats) for that network: nothing crashes, those features are just inactive
until (re)deployed.

---

## Contract source vs. what is deployed

Deployed contracts cannot be changed in place. Edits to `contracts/*.sol`
take effect only if the owner **redeploys** the contract, which gives it a
new address and leaves everything stored in the old one (recorded
deployments, labels, listings, unwithdrawn balances) behind at the old
address. The frontend keeps calling the deployed contracts at the addresses
above, so source changes add functions and never change the signature of one
the app already calls: the old and new versions stay interchangeable for the
app.

Changes in the source that are **not** in the deployed QIE mainnet contracts
unless they are redeployed:

- `DevStationMarketplace`: `buyWithMaxPrice`, `recordDeployWithMaxPrice` and
  `featureWithMaxPrice`, which revert if the price has risen above what the
  caller agreed to. On the deployed contract `buy` / `recordDeploy` /
  `feature` take no maximum, so a creator who sees a QUSDC purchase pending
  can raise the price with `update` first and charge the buyer up to their
  QUSDC allowance (QIE purchases are safe: they must send exactly the price).
  Until a redeploy, approve only the exact price for QUSDC purchases. Also
  `withdrawTo(token, to)`, so a creator whose address cannot receive QIE can
  still withdraw.
- `ContractLabelRegistry`: a two-step ownership transfer
  (`transferOwnership` + `acceptOwnership`) and byte-length caps on the label
  name (128), category (64) and description (1000).
- `ProjectRegistry` and `TemplateRegistry`: byte-length caps on their string
  fields.

---

## Deploying registries to a new chain

```bash
bun run contracts:compile                                       # compile all four contracts
bun run contracts:deploy <family> [testnet|mainnet] --only <Name>   # deploy one (repeatable)
bun run contracts:deploy <family> [testnet|mainnet] --all       # fresh chain only: deploy all four
bun run contracts:verify <family> [testnet|mainnet]             # source-verify on the explorer
```

`contracts:deploy` requires either `--only <Name>` (repeatable) or `--all`:
there is no default, because redeploying a contract a chain already has
(above all `ProjectRegistry`) orphans everything recorded in it. It prints
the list of contracts it will deploy before the 8-second mainnet countdown.

`<family>` is `qie` (the default, and the only chain). Requires `PRIVATE_KEY` (an unprefixed,
server-only var: **never** add it to a hosted deploy, the running app has no
use for it) set to a funded deployer key in `.env.local`.

After deploying, copy the printed addresses into the matching
`VITE_{PROJECT,LABEL}_REGISTRY_ADDRESS_<FAMILY>_<NETWORK>` vars (see the
[table above](#registry-contract-addresses)) in your host's env config, then
rebuild.

`contracts:verify` needs no private key: it reads the addresses back out of
`.env.local` (the same vars above) and recompiles from source to submit the
exact solc standard-JSON input to the chain's Blockscout explorer. Run it
after deploying (once the explorer has indexed the new address, usually
within a minute or two of the deploy tx confirming). It covers all four
contracts, and reads each constructor argument back from the deployed
contract (`autoLabeler`, `protocolTreasury`, or `treasury` + `qusdc`).
Verification must reproduce the deployed bytecode exactly, so a contract
whose source has changed since it was deployed has to be verified against
the commit it was deployed from: `bun run contracts:verify qie mainnet --ref <commit>`.

---

## Keys and on-chain roles

`PRIVATE_KEY` is not just a one-off local key. On the current QIE mainnet
deployment a single wallet holds every privileged role, because
`scripts/deploy.ts` passes the deployer's own address to each constructor:

| Contract              | Roles held by the deployer key                                | Can it be moved?                                                                                                  |
| --------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| DevStationMarketplace | `owner` (moderation, featured prices) and `treasury` (5% fee) | `owner`: yes, two-step `transferOwnership` / `acceptOwnership`. `treasury`: immutable, only by redeploying        |
| ContractLabelRegistry | `owner` (approves community labels) and `autoLabeler`         | `autoLabeler`: yes, `setAutoLabeler`. `owner`: only in the new source (two-step transfer), so only by redeploying |
| TemplateRegistry      | `protocolTreasury` (5% fee)                                   | Immutable, only by redeploying                                                                                    |

The same key is also used beyond the one-time deploy:
`scripts/publish-marketplace.ts` reads `PRIVATE_KEY` (environment or
`.env.local`) to publish DevStation's own marketplace listings.

Recommendations:

- Move the marketplace's `owner` to a multisig now with the existing two-step
  transfer: `transferOwnership(<multisig>)` from the deployer, then
  `acceptOwnership()` from the multisig. A mistyped address cannot take
  ownership, because nothing changes until the new owner accepts.
- If the label registry or template registry is ever redeployed, pass a
  multisig (or a dedicated address) as the treasury and transfer ownership
  to a multisig straight after deploying, keeping the hot deployer key as
  `autoLabeler` only.
- Keep the deployer key off any internet-facing host. Withdraw accrued fees
  regularly, since the treasury address cannot be changed on the deployed
  contracts.

---

## Sponsored deploys (QIE mainnet)

Optional, off by default, configured **per chain**. When that chain's sponsor
private key is set, DevStation can **top up a visitor's own wallet** with
just enough native gas token to cover a deploy: a "Gas-free deploy
(DevStation tops up your wallet)" checkbox appears in LaunchKit's deploy
wizard and the editor's Deploy panel, on that chain's **mainnet only**. The
client and server both hard-check the chain against a small eligible-chains
table (`SPONSOR_ELIGIBLE_CHAIN_IDS` in `src/lib/sponsor/pricing.ts`); this
never applies to testnet or any other chain family, every testnet here
already has a public faucet.

| Chain       | Sponsor key env var   | Budget env var             |
| ----------- | --------------------- | -------------------------- |
| QIE mainnet | `SPONSOR_PRIVATE_KEY` | `SPONSOR_DAILY_BUDGET_QIE` |

**The sponsor wallet never broadcasts the deploy itself.** It sends a plain
native-token transfer to the requester's own connected wallet
(`src/routes/api.sponsor-topup.ts`), sized from a gas estimate of the actual
deploy plus the two registry writes that follow it (`ONCHAIN_WRITE_GAS` × 2,
from `src/lib/contracts.ts`), minus whatever balance that wallet already has.
The requester's wallet then signs and sends everything itself: the CREATE,
`ProjectRegistry.recordDeployment`, `ContractLabelRegistry.submitLabel` -
exactly like a normal self-paid deploy. That means the connected wallet is
**always** the genuine deployer of record: no ownership caveats, no
constructor-argument workarounds, no registry-misattribution risk to design
around.

### Free test QIE on request (QIE Testnet)

The "Get 1 test QIE" button (wallet panel, start screen, and the approval
screen when gas runs short) asks `/api/testnet-drip` for test QIE for the
connected wallet. Nothing is sent unless someone presses it. QIE's
own faucet has no public API, so this sends from a DevStation testnet wallet:

| Setting                         | Default | Meaning                              |
| ------------------------------- | ------- | ------------------------------------ |
| `TESTNET_FAUCET_PRIVATE_KEY`    | unset   | Key of the funded QIE Testnet wallet |
| `TESTNET_DRIP_QIE`              | `1`     | Test QIE sent per request            |
| `TESTNET_DRIP_DAILY_BUDGET_QIE` | `200`   | Rolling 24h ceiling (stops at 90%)   |

Each request is signed by the wallet being funded; a wallet that already has
test QIE gets nothing; there are per-IP and global limits and a shared daily
quota; and a wallet is funded once per 24h within the rolling budget, both
kept in the send ledger (below), so they hold across instances. Without the
key, or when the faucet wallet is low or over budget, the drip asks QIE's own
faucet API (`https://www.qie.digital/api/faucet`, 2 test QIE per wallet per
24h) instead, at most once per wallet per day and 60 times a day in all
(`USAGE_CAP_QIEFAUCET_*`).

**This is genuinely new infrastructure, not a config toggle to flip lightly.**
Unlike `PRIVATE_KEY` above (which holds the contracts' privileged roles but
is not loaded by the web app), each `SPONSOR_PRIVATE_KEY*` is held live by the
running server and spends real mainnet funds in response to requests. Treat
each like an exchange hot wallet, and use a separate dedicated wallet per
chain rather than reusing one key across chains.

**Abuse model (read before enabling): this is a real token faucet, not just
a gas payer.** Requests are authenticated: the caller must sign a message
(`src/lib/sponsor/request-auth.ts`) proving they control the address the gas
is sent to, and that signature is bound to the address + chain and expires
after 5 minutes, so it cannot be replayed. Signing costs no gas, so a wallet
with a zero balance can still request. On top of that, requests are
rate-limited per wallet, per IP and globally. The caller must also be signed
in to DevStation (the grant cookie from `/api/access`) as that same wallet.
`src/routes/api.sponsor-topup.ts` then enforces these hard limits:

- **One top-up per wallet per 24 hours**, and **five per wallet per 30 days**,
  kept in the shared document store, so they hold across server instances
  and restarts (unlike the in-process rate limiter).
- **The payout is sized from a gas figure the server computes from the
  code's size** (`boundedDeployGas` in `src/lib/sponsor/pricing.ts`:
  intrinsic gas, the CREATE, calldata, code deposit and a constructor
  allowance). The requester's own estimate counts only when it is lower, and
  creation code above EIP-3860's 49,152 bytes or deploys estimated above
  6,000,000 gas are refused (`too_large`), so a constructor written to burn
  gas cannot inflate its own payout.
- **No single top-up may exceed 1/20 of the chain's daily budget**
  (`too_large`).

Those controls stop an anonymous script from draining the wallet, but they
do **not** make sponsorship free of abuse: the native token lands in the
requester's wallet _before_ any deploy happens, so nothing forces it to be
spent on one: someone with many fresh wallets can still farm one capped
top-up per wallet per day, up to the daily budget. Note also that the rate limiter is in-process (see
`src/lib/rateLimit.server.ts`), so on serverless it is friction rather than a
hard guarantee. The durable backstop is that chain's daily budget var
(default `5`): a rolling 24h spend ceiling per chain, kept in a **send
ledger** (`src/lib/sponsor/ledger.server.ts`, one Netlify Blobs document per
paying wallet). Every top-up is reserved in the ledger with compare-and-swap
_before_ it is broadcast, so concurrent requests on any number of instances
cannot pass the budget together; a reservation is released if the send fails
and kept (counted) once broadcast. The explorer's history is read as a second
opinion and can only make the check stricter: it asks for the wallet's
outgoing transactions only and pages back until it has covered 24 hours, so
transfers _to_ the sponsor address cannot hide its own sends. Sponsorship
stops at **90% of the budget**. With no document store, sponsorship refuses
rather than run unmetered. Once a
chain's daily cap is hit, top-up requests on that chain start failing with
`budget_exhausted` until spend rolls off the 24h window: the other chain is
unaffected, since each has its own independent budget. The app can't lose
more than roughly the configured daily budget per chain per day; that whole
budget could still be drained by one actor within minutes if they choose to,
with nothing to show for it on DevStation's side (no deploy, no registry
record).

**A wallet that already has enough of the native token gets no top-up** -
the server checks the requester's current balance first and only sends the
shortfall, so sponsorship doesn't hand out free tokens to wallets that don't
need it.

Enable a chain by setting its sponsor private key (and optionally its daily
budget var) on the host and rebuilding: see `.env.example`.

---

## AI proxy setup

Code with AI, the editor assistant and the editor terminal's `build` command
run on **Qwen3.8 27B on the Fortytwo network**, through this app's `/api/ai`
proxy. (The Coding Agent at `/agent` makes its model calls through its own
route; see [Coding Agent](#coding-agent).) There is
no provider picker and no bring-your-own-key mode: Fortytwo does not accept
calls from a browser (it refuses the CORS preflight), so the key has to live on
the server. The whole setup is one variable:

| Variable           | Value    | Notes                                |
| ------------------ | -------- | ------------------------------------ |
| `FORTYTWO_API_KEY` | your key | Server-only. Never `VITE_`-prefixed. |

Optional: `FORTYTWO_MODEL` (default `qwen/qwen3.8-27b`), `FORTYTWO_ENDPOINT`
(default `https://api.fortytwo.network/v1/chat/completions`) and
`AI_REASONING_EFFORT` (default `none`; `low` turns Qwen's reasoning back on,
at the cost of a slower first token).

What one request, and one day, may cost:

| Variable                   | Default    | Meaning                                                                                                                               |
| -------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_MAX_TOKENS`            | `16384`    | Reply ceiling per request. May be raised up to the provider's maximum (235929 for Qwen on Fortytwo); higher values are clamped to it. |
| `AI_MAX_INPUT_CHARS`       | `200000`   | Largest prompt (all messages together) a request may send; the system prompt has a smaller ceiling of its own.                        |
| `AI_TOKENS_PER_WALLET_DAY` | `400000`   | Daily AI token budget (input and output) per wallet.                                                                                  |
| `AI_TOKENS_GLOBAL_DAY`     | `20000000` | Daily AI token budget for everyone together. With it spent, the proxy refuses until 00:00 UTC.                                        |
| `USAGE_CAP_TOKENS_IP`      | `4000000`  | Daily AI token budget per network (one IP address, or one IPv6 /64), so many fresh wallets on one connection share a budget.          |

A request reserves its largest possible cost against both budgets before
the provider is called and settles to the provider's reported usage when the
reply ends. The proxy only answers signed-in wallets and is also rate limited
per wallet, per IP and globally. These hold on DevStation's side; set a spend
cap at the provider as well (see [Before going live](#before-going-live)).

### Worth knowing

**Env changes need a redeploy.** The proxy runs inside the Nitro server
function, which reads `process.env` from the environment captured at deploy
time. Editing a variable in the Netlify dashboard does **not** affect the
running function: trigger a redeploy afterwards, or the old value stays live.

---

## Remix IDE and hackathons

Two more hostnames serve parts of the same deployment. On Netlify add both as
**domain aliases** of the site (Domain management → Add domain alias); with
Netlify DNS the record and certificate are created for you.

| Hostname                      | What it serves                                                       |
| ----------------------------- | -------------------------------------------------------------------- |
| `ide.devstation.online`       | The Remix IDE, with the DevStation wallet (built-in default)         |
| `hackathon.devstation.online` | DevStation Hackathons: its own app, with email and password accounts |

**Remix IDE** (LaunchKit → Remix IDE) is served from its own origin so it
never shares one with the wallet. That origin must never have served the
console (browsers keep a wallet vault per origin), which is why it is not the
site's netlify.app address. `netlify.toml` rewrites every path on it to the
server (that rule is in `public/_redirects`), so none of the console's
static files can answer there. Until the
alias exists, the console embeds Remix's public site without the wallet.
Elsewhere set:

| Variable            | Example                       | Meaning                                                                    |
| ------------------- | ----------------------------- | -------------------------------------------------------------------------- |
| `REMIX_IDE_ORIGIN`  | `https://ide.example.com`     | Where Remix is served (a host of this deployment that serves nothing else) |
| `REMIX_IDE_PARENTS` | `https://console.example.com` | Console origins allowed to embed it (comma-separated)                      |

**DevStation Hackathons** keeps accounts, events and entries in the console's
records store (Netlify Blobs). People register with a name, an email and a
password and confirm the email with a six-digit code; a wallet is optional and
is linked for payouts and deploy proofs.

| Variable               | Example                                             | Meaning                                                                                   |
| ---------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`       | `re_…`                                              | Sends the confirmation and password-reset codes. Required: without it nobody can register |
| `MAIL_FROM`            | `DevStation Hackathons <noreply@devstation.online>` | Sender; its domain must be verified in Resend                                             |
| `SESSION_SECRET`       | 48 random bytes, base64                             | Keys the hashed codes (and the other session cookies). Required when deployed             |
| `HACKATHON_ORGANISERS` | `you@example.com,0xabc…`                            | Accounts (email, id or linked wallet) that may create events                              |

With `HACKATHON_ORGANISERS` unset nobody can create events; existing events
keep working. QIE Hackathon 3.0 is listed from QIE's site
(`src/lib/hackathons/featured.ts`); its registration and submission stay on
hackathon.qie.digital.

## Published apps

Apps published from Apps (`/launchkit/apps`) go live at `<name>.<apps domain>`
(`devstation.online` unless `VITE_APPS_DOMAIN` says otherwise). Everything
happens in this one Netlify site; no other server or Netlify site is involved.

- **Files** are stored in Netlify Blobs (`src/lib/publish/sites.server.ts`)
  and served by hostname from the server function
  (`src/lib/publish/serve.server.ts`). A republish deletes the version it
  replaced; unpublishing deletes the app's files and keeps only a tombstone
  with the time it was removed.
- **Addresses**: Netlify routes a hostname to the site only once the site
  lists it, and a wildcard alias cannot be added. So each app's hostname is
  added to the site's domain aliases through Netlify's API, which needs
  **`NETLIFY_SITE_TOKEN`** (a token of the team that owns the site). The apps
  that should have an address are kept in one document (`aliases/state` in the
  published-sites store), and every publish or unpublish reconciles Netlify's
  whole list against it, leaving non-app aliases (console, hackathon, ide...)
  alone (`src/lib/publish/app-host.server.ts`). Without the token, apps are
  stored but never open, and `/status` shows publishing as off.
- **Capacity**: Netlify caps a site's domain aliases. The cap is not
  published, so DevStation allows **`NETLIFY_MAX_ALIASES`** app addresses
  (default 90). Past it, a new app is refused before any quota is spent
  ("DevStation can host N live apps right now; it is full..."); unpublishing
  frees a place. Ask Netlify support for the real cap before raising it.
- **Static files**: Netlify serves `dist/` before the function on every host,
  so the edge function `netlify/edge-functions/app-hosts.ts` sends every path
  of an app's host to the server (and changes nothing for DevStation's own
  hosts). It reads `VITE_APPS_DOMAIN` / `VITE_ROOT_DOMAIN` at run time: give
  those variables the Functions scope (or "All") in Netlify.
- **Retired**: `/api/apps-deploy`, which created a Netlify site per app on the
  operator's account with `NETLIFY_AUTH_TOKEN`, is gone. Remove
  `NETLIFY_AUTH_TOKEN` and `NETLIFY_ACCOUNT_SLUG` from the site, and delete the
  sites it created from the Netlify team if they should not stay up.
- **Reserved names**: DevStation's own hosts, sign-in, wallet and QIE product
  names, `admin*`, `www*`, punycode (`xn--`) and anything containing
  "devstation" cannot be published (`src/lib/publish/sites.ts`).

### Owner action: a separate domain for published apps

Published apps are arbitrary pages on a subdomain of DevStation's own domain.
DevStation's cookies are `__Host-` cookies, so an app cannot read, set or
replace them. But a page on `app.devstation.online` **can** set cookies for
`.devstation.online`, and enough large ones make every request to the console
too big to answer ("cookie bombing"): visitors who opened that app cannot
reach DevStation until they clear their cookies. No response header prevents
it; a `sandbox` Content-Security-Policy without `allow-same-origin` would, but
it also takes `localStorage` and cookies away from every app, which breaks
ordinary apps, so it is not set.

The real fix is for the owner:

1. Register a separate domain for apps only (e.g. `devstation-apps.net`).
2. Point `*.<that domain>` at the Netlify site (DNS), and add the domain to
   the site in Netlify.
3. Set `VITE_APPS_DOMAIN=<that domain>` (build and Functions scope) and
   redeploy. Apps are then published and served there, and the edge
   function, the alias reconciler and the server all follow it. Apps already
   published keep their names and move to `<name>.<that domain>`; their old
   aliases under DevStation's domain are no longer app hosts, so remove them
   in Netlify by hand, and tell the apps' owners.
4. Submit the domain to the [Public Suffix List](https://publicsuffix.org/)
   (a "PRIVATE" entry), so browsers treat each app as its own site and one
   app cannot set cookies for another.

## Coding Agent

The Coding Agent (formerly Roots) is served by this site at `/agent`, with its
APIs under `/api/agent/*`. It needs a Supabase project of its own, Vercel
Sandbox credentials and a few server-only variables. It also adds two Netlify
functions at build time: a background function for long model calls, and a
daily scheduled sweep. roots.devstation.online redirects to it once that
domain is an alias of this site. Everything, including what has not been
tested live, is in [docs/integration/ROOTS.md](docs/integration/ROOTS.md).

## Running on another domain

Nothing in the code names a domain: every link, check and address comes from
configuration (`src/lib/site-hosts.ts`). To run DevStation on a QIE domain, set these and redeploy.

| Variable             | Where           | What                                                                                                                                  |
| -------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_ROOT_DOMAIN`   | console build   | Three hosts: landing at `<root>`, `console.<root>`, `docs.<root>`. Leave empty for one host.                                          |
| `VITE_PUBLIC_DOMAIN` | console build   | With one host: the host itself, e.g. `devstation.qie.digital`.                                                                        |
| `VITE_APPS_DOMAIN`   | console build   | Published apps at `<name>.<domain>`. Defaults to the root domain.                                                                     |
| `PUBLIC_ORIGINS`     | console runtime | The site's own origin(s), e.g. `https://devstation.qie.digital`: the only hosts the request-security check and wallet sign-in accept. |

Also outside the code:

- **DNS**: the domain (and `console.`/`docs.` with a root domain) as CNAMEs to
  the Netlify site; for published apps, a wildcard `*.<apps domain>` to the
  same Netlify site. The console stores published apps (Netlify Blobs) and
  serves them by hostname (`src/lib/publish/serve.server.ts`), so no other
  server is involved.
- **GitHub sign-in**: `redirect_uri` is built from the request's own origin,
  and GitHub sign-in is only offered in the console (Apps, the account
  panel), so the OAuth app needs one callback per console host:
  `https://console.<root>/api/github/callback`, or the single host's without
  a root domain. The landing page, docs and hackathon site do not use it.
  An OAuth app takes up to 10 callback URLs, so staging can share it.
- **Netlify**: add the domain under Domain management. Each published app's
  hostname is added as a domain alias by the console itself (see
  [Published apps](#published-apps)); Netlify issues the certificates once
  DNS points at it.

### Staging at devstation.qie.digital

One host, testnet-first, for VortX to try before handover:

1. A separate Netlify project from this repository (branch `main`), so its
   keys and data stay apart from production.
2. Environment: `VITE_PUBLIC_DOMAIN=devstation.qie.digital`,
   `PUBLIC_ORIGINS=https://devstation.qie.digital`, `SESSION_SECRET` (its
   own), `FORTYTWO_API_KEY` (the AI), `TESTNET_FAUCET_PRIVATE_KEY` (test QIE).
   Leave out the mainnet sponsor key so staging cannot spend real QIE.
3. QIE adds `devstation.qie.digital CNAME <staging project>.netlify.app`, and
   the domain is added to the project.
4. Check `/status` on the staging host: every service set up shows green.
