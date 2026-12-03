# DevStation

The terminal agent: **[docs/CLI.md](docs/CLI.md)** — install, use, debug, uninstall.

**The AI Developer OS for QIE and Web3.** Describe it. Build it. Ship it.

DevStation is a complete, onchain developer console for **QIE**. It brings the everyday work of a smart-contract developer into one place: write and compile Solidity in the browser, deploy reviewed, ready-to-deploy templates (not independently audited), generate and deploy contracts with an AI agent, decode any transaction, browse the chain with a built-in block explorer, and label contracts onchain. Everything runs against live networks, and the records that matter (your deployments and the contract label registry) live onchain, not in a private database.

- **Live app:** <https://devstation.online>
- **Networks:** QIE Testnet and **QIE Mainnet (default)**, and no other chain. Full chain IDs, RPCs, explorers, and registry addresses are in **[DEPLOYMENT.md](./DEPLOYMENT.md)**.
- **Explorer coverage:** both QIE networks are Blockscout-backed, so wallet, deploy, verification, the onchain registries and the built-in Explorer dashboard work on each: see [DEPLOYMENT.md](./DEPLOYMENT.md#explorer-availability-per-chain).
- **Coding Agent (formerly Roots):** part of this repository, at <https://console.devstation.online/agent> (APIs under `/api/agent/*`). roots.devstation.online redirects there, as do the old `/launchkit/coding-agent` and `/launchkit/app-builder` addresses. Setup, environment and what it needs: [docs/integration/ROOTS.md](docs/integration/ROOTS.md).

> Originally scaffolded on a TanStack Start template. Now fully wired to the chain: real RPC reads, real deployments, real onchain registries, no mock data on the critical paths.

---

## Table of contents

- [What's inside](#whats-inside)
- [Feature tour](#feature-tour)
  - [LaunchKit](#launchkit)
  - [Routebook](#routebook)
  - [Explorer](#explorer)
  - [AI assistant](#ai-assistant)
  - [Wallets](#wallets)
- [Onchain registries](#onchain-registries)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Project structure](#project-structure)
- [Scripts](#scripts)
- [Known limitations](#known-limitations)
- [License](#license)

For hosting steps, the full per-chain network config, and deployed registry
addresses, see **[DEPLOYMENT.md](./DEPLOYMENT.md)**.

---

## What's inside

| Area                   | What it does                                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **LaunchKit**          | Deploy reviewed contract templates (not independently audited), write and compile Solidity in the browser, and generate, audit, and deploy contracts with an AI agent, on any supported chain. |
| **Routebook**          | Decode any transaction, on any supported chain, into a readable call tree with internal calls, events, and onchain contract labels.                                                            |
| **Explorer**           | A native, Etherscan-style block explorer for blocks, transactions, addresses, tokens, and holders, across every supported chain and network.                                                   |
| **Onchain registries** | A ProjectRegistry records every deployment, and a ContractLabelRegistry gives contracts human-readable names, per chain.                                                                       |
| **Remix IDE**          | The full Remix IDE inside DevStation (LaunchKit → Remix IDE) on its own origin, with the DevStation wallet as its wallet and every transaction approved on DevStation's screen.                |
| **Apps**               | Apps cloned from the Marketplace or made with `build` in the editor's terminal, kept in the browser, previewed live and published to `<name>.devstation.online` (`/launchkit/apps`).           |
| **QIE Apps**           | QIE ecosystem apps (DEX, bridge, faucet and more) opened beside the console (`/launchkit/plugins`).                                                                                            |
| **Learn**              | Step-by-step tutorials (`/learn`), the console's front page for first-time visitors.                                                                                                           |
| **Hackathons**         | Organisers run hackathons and bounties: registration, submissions with on-chain proof, judging, winners and recorded prize payouts (`/hackathons`, or `hackathon.<domain>`).                   |
| **Docs**               | A built-in, multi-page documentation section at `/docs` (or `docs.<domain>`).                                                                                                                  |

---

## Feature tour

### LaunchKit

- **Marketplace** (`/launchkit/marketplace`): builders sell contract templates, whole apps, agent skills and UI kits, priced in QIE or QUSDC, one-time or per deploy, with tips and paid featured placement. Creators keep 95% and withdraw from the Earnings page. Terms and access live in `DevStationMarketplace` on QIE Mainnet (`0xeeae4de6198cbcc837240115e86554c6968ba51d`, source-verified); paid files are stored by the console (Netlify Blobs) and released only to wallets the contract says have paid. The built-in templates (ERC20, ERC721, Soulbound NFT, MultiSig, Timelock, Staking, Payment Splitter and more) are listed there as official, free listings with their real onchain deploy counts. Two former built-ins are paid official listings instead: Token Vesting (10 QIE) and Stablecoin Invoices (5 QUSDC), see `src/lib/marketplace/paid.ts`. `/launchkit/templates` redirects to it.
- **Contract Editor** (`/launchkit/editor`): a Monaco editor with Solidity highlighting, a file workspace persisted to `localStorage`, a colored compiler terminal with an interactive command prompt, and **in-browser compilation** via a `solc` Web Worker (no backend). Picks any solc 0.7 to 0.8.26 and resolves OpenZeppelin imports (`@openzeppelin/contracts` and `@openzeppelin/contracts-upgradeable`, pinned to 5.0.2) from a CDN; other external imports are not resolved.
- **Code with AI** (`/launchkit/ai`): two modes. In **Chat**, the assistant writes secure, production-grade Solidity and audits contracts you paste, graded by severity; generated code blocks open straight in the Contract Editor. In **Agent** mode it goes autonomous: describe a contract, and it generates the source, compiles it in the browser, fixes its own compiler errors (up to five attempts), then deploys with your connected wallet, showing a constructor-argument form to review before you sign. See [AI assistant](#ai-assistant).
- **Deploy** (`/launchkit/deploy`): a guided flow generated from a template's constructor. DevStation validates and encodes the arguments, compiles in a browser worker, sends the creation transaction through your wallet, and records the deployment onchain. The success screen links straight into Routebook and the DevStation explorer. On **QIE mainnet**, an optional "Gas-free deploy" checkbox tops your own connected wallet up with just enough native gas token to cover the deploy, your wallet still signs and sends everything itself, so it's always the real deployer of record, see [DEPLOYMENT.md](./DEPLOYMENT.md#sponsored-deploys-qie-mainnet).
- **Projects** (`/launchkit/projects`): a per-wallet history of everything you have deployed through DevStation, read from the onchain ProjectRegistry and merged with local history. Scoped to the connected wallet.

### Routebook

- **Transaction inspector** (`/routebook`): paste any transaction hash from any supported chain and it decodes the call into a tree of internal calls, decoded arguments, ERC-20 transfers, approvals (with risk flags), events, and a human-readable revert reason on failure.
- **Label Registry** (`/routebook/labels`): human-readable names for contracts, stored onchain in the ContractLabelRegistry. Deploys through DevStation are auto-labeled (pre-approved); community submissions await approval.

### Explorer

A native block explorer scoped to the network in the URL so a link always names its chain: `/explorer/mainnet`, `/explorer/testnet` (the bare `/explorer` redirects to your selected network). Each network reads its own Blockscout v2 API directly.

- **Dashboard:** native token price, market cap, average block time, total blocks and transactions, gas price, network utilization, plus live latest-blocks and latest-transactions feeds and a universal search (address, transaction hash, or block number).
- **Transaction page:** status, block and confirmations, timestamp, from and to, token transfers, value, fee, gas price, gas usage, EIP-1559 fees, nonce, event logs, and decoded or raw input data.
- **Block page:** height with prev/next, miner, reward, gas used and limit, base fee, burnt fees, size, hashes, and the block's transactions.
- **Address page:** balance and fiat value, counters, creator, and tabs for Transactions, Token Transfers, Tokens held, Internal Txns, Logs, and (for contracts) verified Contract source.
- **Token page:** supply, holders, transfers, decimals, with ranked holders and ownership percentages.

A prominent Testnet/Mainnet badge in the header makes the active chain unmistakable, and a network dropdown switches between any chain + network combination. Every in-app explorer reference points to this built-in explorer.

### AI assistant

Code with AI (chat and agent), the editor assistant and the editor terminal's `build` command run on **Qwen3.8 27B on the Fortytwo network**. Requests go through the app's `/api/ai` server proxy, which holds the Fortytwo key, so nothing sensitive reaches the browser and there is no provider or key to configure in the UI. The proxy caps each request's input and output and meters every token against daily budgets per wallet and in total (see [DEPLOYMENT.md](./DEPLOYMENT.md#ai-proxy-setup)).

### Remix IDE

`/launchkit/remix` hosts the real Remix IDE, served from DevStation's own Remix address (a separate origin from the console, so Remix's code never reaches the wallet). Remix's Deploy & run uses an EIP-6963 "DevStation Wallet" that asks the console over `postMessage`; signing requests open DevStation's approval screen, only QIE Testnet and Mainnet are offered, and Remix compiles for `shanghai` (QIE has no MCOPY). See `/docs/remix`.

### Hackathons and bounties

`/hackathons` lists events; organisers (accounts or wallets in `HACKATHON_ORGANISERS`) create them, entrants register and submit a deployed contract, judges score, and organisers publish winners and record prize payouts that are checked on chain. Records are kept in the document store (Netlify Blobs). See `/docs/hackathons`.

### Wallets

- **The DevStation Wallet, and only it.** The console has one connector (`devstation-burner`): a self-custody wallet made in the browser, either instantly or protected by a password. A password-protected wallet's mnemonic is **encrypted** (AES-GCM + PBKDF2, Web Crypto) and stored only in your browser. Browser extension wallets are not offered in the console; Remix IDE gets the same wallet over EIP-6963.
- Connections survive page refreshes and are cleared only on disconnect, browser-data clear, or closing the browser. The selected network (not the wallet's current chain) drives reads everywhere; write flows prompt you to switch when the two differ.
- A "get [token] for gas" link surfaces when the native balance is low, pointing at that chain's own DEX/faucet where one is configured.

---

## Onchain registries

Two dependency-free Solidity contracts back the core app: **ProjectRegistry** records every deployment against the deploying wallet and keeps a global `totalDeployments` counter (powering the per-wallet Projects page and the Overview's ecosystem stats), and **ContractLabelRegistry** stores human-readable contract labels with a source (auto, community, or verified) and the submitter.

Two more back the Marketplace on QIE Mainnet: **DevStationMarketplace** (listings, purchases, per-deploy payments, tips, featuring) and **TemplateRegistry** (community templates whose Solidity is stored onchain). These are deployed contracts: changes to `contracts/*.sol` only take effect if they are redeployed, see [DEPLOYMENT.md](./DEPLOYMENT.md#contract-source-vs-what-is-deployed).

Each chain is a **separate deployment** with its own addresses: only QIE is currently wired in; the full address table (and how to deploy to the rest) is in **[DEPLOYMENT.md](./DEPLOYMENT.md#registry-contract-addresses)**.

Registry writes use an explicit gas limit on chains whose `eth_estimateGas` under-reports what a storage-writing call needs (QIE's, for example, can return roughly 24k for a call that actually uses about 275k, which would otherwise run the write out of gas). This costs a negligible fraction of a token at those chains' gas prices.

---

## Tech stack

| Layer           | Choice                                                         |
| --------------- | -------------------------------------------------------------- |
| Framework       | TanStack Start + TanStack Router (SSR, file-based routing)     |
| UI              | React 19, Tailwind v4                                          |
| Web3            | viem + wagmi 2.x (one connector: the in-app DevStation Wallet) |
| Editor          | Monaco (`@monaco-editor/react`) + browser `solc` Web Worker    |
| State / data    | Zustand, TanStack Query, `localStorage` persistence            |
| Explorer data   | Blockscout v2 API, via chain-scoped server proxies             |
| Build / runtime | Vite 7, Bun, Nitro (host-aware deploy presets)                 |

---

## Quick start

Requires [Bun](https://bun.sh).

```bash
bun install
cp .env.example .env.local   # optional: sensible defaults are built in
bun run dev                  # http://localhost:8080
```

Everything works with zero config against QIE Testnet. Set env vars to point at deployed registries on other chains, enable mainnet onchain features, or configure AI: the full per-chain network config and registry addresses live in **[DEPLOYMENT.md](./DEPLOYMENT.md)**, along with hosting steps for Vercel/Netlify.

```bash
bun run build      # production build (host-aware preset: see DEPLOYMENT.md)
bun run lint
bun run format
```

---

## Configuration

All client-readable vars use the **`VITE_`** prefix. Vite inlines them into the browser bundle at **build time**, so on a hosted deploy you set them in the host dashboard and **rebuild** (changing them at runtime has no effect). Copy `.env.example` to `.env.local` for local dev. **`.env.local` is gitignored; never commit it.**

Per-chain network endpoints and registry contract addresses are covered in **[DEPLOYMENT.md](./DEPLOYMENT.md#network-configuration)**: this section only covers the app-level config that isn't chain-specific.

### AI assistant (optional)

The assistant uses Qwen3.8 27B on Fortytwo through the server proxy. Set:

| Variable              | Purpose                                                                         |
| --------------------- | ------------------------------------------------------------------------------- |
| `FORTYTWO_API_KEY`    | **Required for AI.** Server-only Fortytwo key (no `VITE_` prefix).              |
| `FORTYTWO_MODEL`      | Optional. Defaults to `qwen/qwen3.8-27b`.                                       |
| `AI_REASONING_EFFORT` | Optional. Defaults to `none` for fast replies; `low` turns Qwen's reasoning on. |

### QIE ecosystem (optional)

| Variable                                                    | Purpose                                                                                                               |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `VITE_QUSDC_ADDRESS_MAINNET` / `VITE_QUSDC_ADDRESS_TESTNET` | QUSDC (QIE stablecoin) per network. Mainnet is built in; testnet has no canonical QUSDC, so its balance stays hidden. |

### Server-only

| Variable                                   | Purpose                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PRIVATE_KEY`                              | Used by `scripts/deploy.ts` and `scripts/publish-marketplace.ts`, never by the running app. Lives in `.env.local`. **Never** add it to a host. On QIE mainnet this deployer key also holds the contracts' owner, treasury and auto-labeler roles: see [DEPLOYMENT.md](./DEPLOYMENT.md#keys-and-on-chain-roles).                                                   |
| `SPONSOR_PRIVATE_KEY`                      | Optional. A live, funded QIE mainnet wallet the running app tops visitors' own wallets up from (not a relayer, see [DEPLOYMENT.md](./DEPLOYMENT.md#sponsored-deploys-qie-mainnet)). Unlike `PRIVATE_KEY` above, this one _is_ meant to be set on a host, but only if you understand the abuse model, it's closer to an open token faucet than a scoped gas payer. |
| `SESSION_SECRET`                           | **Required when deployed.** Signs wallet grants, keys the sign-in codes and seals GitHub sessions. A deployment without it refuses wallet sign-in, sign-in codes and grants. 32+ random bytes.                                                                                                                                                                    |
| `TESTNET_FAUCET_PRIVATE_KEY`               | Optional. Funded testnet wallet behind "Get 1 test QIE"; without it the drip asks QIE's own faucet.                                                                                                                                                                                                                                                               |
| `NETLIFY_SITE_TOKEN`                       | Needed to publish apps: adds each app's `<name>.<apps domain>` alias to the Netlify site.                                                                                                                                                                                                                                                                         |
| `RESEND_API_KEY` / `MAIL_FROM`             | The key is required for hackathon accounts (sign-up and password-reset codes); `MAIL_FROM` is optional.                                                                                                                                                                                                                                                           |
| `HACKATHON_ORGANISERS`                     | Who may create hackathons and bounties: account emails, account ids or wallet addresses, comma-separated.                                                                                                                                                                                                                                                         |
| `REMIX_IDE_ORIGIN` / `REMIX_IDE_PARENTS`   | The embedded Remix IDE's own origin, and the pages allowed to frame it.                                                                                                                                                                                                                                                                                           |
| `USAGE_CAP_<SERVICE>_<GLOBAL\|WALLET\|IP>` | Override a daily cap (AI, DRIP, SPONSOR, PUBLISH, QIEFAUCET, SHARE, PLUGINS, MAIL).                                                                                                                                                                                                                                                                               |

Every variable the app reads is listed, with what it does, in **[.env.example](./.env.example)**. Hosting-preset overrides (`NITRO_PRESET`, etc.) are covered in **[DEPLOYMENT.md](./DEPLOYMENT.md#hosting)**.

---

## How it works

- **Onchain by default.** Deployments are recorded in the ProjectRegistry and contract names live in the ContractLabelRegistry, so the data is auditable and portable rather than locked in a private database. The Projects page reads `getDeployments(yourWallet)`; the Overview reads the global counter and derives unique deployers from the registry's transaction history.
- **Compilation in the browser.** Solidity is compiled by a real `solc` build loaded in a Web Worker. There is no server compile step and nothing to install.
- **A small server where it must be one.** Server routes hold what cannot be in a browser: the AI key (`/api/ai`), the gas sponsor and testnet faucet wallets, publishing, the GitHub session, hackathon records and paid listing files. Small JSON documents (daily usage counters, the paying wallets' send ledger, published apps, hackathons) live in Netlify Blobs with compare-and-swap, so limits and budgets hold across every function instance; the value-moving ones refuse rather than run uncounted when that store is unavailable.
- **Security headers.** Pages are sent with `frame-ancestors 'none'` (except the Remix plugin page, which only Remix may frame), Referrer-Policy, Permissions-Policy, and a full script/connect policy in `Content-Security-Policy-Report-Only`, with violations logged by `/api/csp-report`.
- **Explorer via a server proxy.** Each chain's Explorer data (Blockscout) is fetched through a chain-scoped server function. Fetching server-side avoids browser CORS limits and keeps the explorer working under SSR. The proxy validates the request path against the known API namespace, so it cannot be used to fetch arbitrary URLs.
- **SSR everywhere.** Routes are server-rendered, so deep links and refreshes resolve correctly through the SSR server function.

---

## Project structure

```
contracts/              ProjectRegistry.sol, ContractLabelRegistry.sol, TemplateRegistry.sol,
                        DevStationMarketplace.sol (+ out/ artifacts)
scripts/                compile.ts (solc), deploy.ts / verify.ts (viem, per-network),
                        publish-marketplace.ts (official listings), build-cli.ts (CLI binaries)
packages/cli/           the `devstation` terminal agent: npm wrapper + binary installer (see docs/CLI.md)
src/
  routes/               file-based routes (TanStack). __root.tsx is the app shell.
    explorer.$network.* network-scoped block explorer (dashboard, tx, block, address, token, lists)
    launchkit.*         marketplace, editor, AI, App Builder, apps, deploy, projects, Remix IDE
    hackathons.*        hackathon and bounty hub
    routebook.*         transaction inspector + label registry
    docs.*              multi-page documentation
    api.*               server routes: AI proxy, publish, listings, sponsor top-up, testnet drip,
                        GitHub, hackathons, status
  components/
    explorer/           explorer UI, lists, search, formatters
    editor/             Monaco editor, terminal, deploy panel, contract interactor
    ai/                 chat + autonomous agent surfaces
    marketplace/        listing cards, badges, marketplace UI
    deploy/             post-deploy verification + actions
    web3/ layout/ shared/ docs/  wallet, app shell, primitives, docs primitives
  lib/
    agent/              the coding agent: loop, tools, policy, sandboxed exec, git, MCP
      cli/              the terminal front end of the same agent (built by scripts/build-cli.ts)
    appgen/             app generation for the editor's `build` command: turns a deployed
                        contract into a standalone web app, checked statically, previewed live
    marketplace/        listing bundles, content hashing, paid built-ins
    sponsor/            sponsored-deploy pricing, request auth, the paying wallets' send ledger,
                        explorer spend reading, QIE faucet fallback
    records/            document store (Netlify Blobs / disk), daily usage quotas, status
    remix-ide/          the hosted Remix IDE: proxy host, injected wallet bridge, RPC policy
    hackathons/         hackathon and bounty model, storage, on-chain proof and payout checks
    labels/             label categories and contract-creator lookups
    chains.ts           QIE Testnet and Mainnet as viem chains + DEX URL
    contracts.ts        per-chain registry/marketplace addresses + write gas limit
    explorer/           network slug mapping, formatters, Blockscout types
    ai-settings.ts ai.ts ai-agent.ts  the AI model, streaming client to /api/ai, agent protocol
    burner/             in-app encrypted wallet (vault, connector, store)
    compiler*.ts        browser solc Web Worker + interface
    data/               built-in contract templates
    api/                server functions: network status, ecosystem stats, explorer proxy,
                        verify (Blockscout), ai
    abis/               generated contract ABIs + bytecode
  hooks/                useProjectRegistry, useContractLabels, useMarketplace, useTemplateRegistry,
                        useExplorer, useTemplateDeploys, useCodeAgent, ...
vercel.json             Vercel SSR config: see DEPLOYMENT.md
netlify.toml            Netlify SSR config: see DEPLOYMENT.md
public/_redirects       Netlify SSR catch-all
```

---

## Scripts

| Command                                                | Description                                                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `bun run dev`                                          | Dev server (http://localhost:8080)                                                                |
| `bun run build`                                        | Production build (host-aware preset)                                                              |
| `bun run preview`                                      | Preview the production build                                                                      |
| `bun run lint` / `bun run format`                      | ESLint / Prettier                                                                                 |
| `bun run test`                                         | Unit and route tests (`bun test`)                                                                 |
| `bun run scripts/check-secrets.ts`                     | Fail on credential-shaped strings in tracked files (Netlify's deploy-time secret scan, earlier)   |
| `bun run contracts:compile`                            | Compile the four contracts to ABIs + artifacts                                                    |
| `bun run contracts:deploy [mainnet] --only <Name>`     | Deploy one contract to QIE (testnet by default); `--only` is repeatable, `--all` deploys all four |
| `bun run contracts:verify <family> [testnet\|mainnet]` | Source-verify the deployed contracts on the chain's explorer                                      |

---

## Known limitations

- **Contract verification** is implemented on every active chain, verifying through each chain's own Blockscout explorer. A verifier service may not always confirm a submission immediately; when that happens the contract still works and is fully usable, and the verification request completes once the service accepts it.
- QIE's `eth_estimateGas` is unreliable for storage-writing calls; DevStation pins explicit gas limits on registry writes to work around it.
- QIE's testnet explorer skips blocks while it re-indexes, so explorer-backed views (verification, activity) can miss recent testnet transactions until it catches up.
- The script/connect Content-Security-Policy is report-only for now; it will be enforced once the reports show it blocks nothing legitimate.
- Sponsored gas, the testnet drip and the QIE faucet fallback need the document store (Netlify Blobs); on a host without it they are switched off rather than run unmetered.

---

## License

DevStation is released under the [MIT License](./LICENSE).
