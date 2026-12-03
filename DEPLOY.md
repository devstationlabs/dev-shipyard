# Deploying the DevStation Registries

DevStation uses four on-chain contracts:

| Contract                | Purpose                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `ProjectRegistry`       | Records every contract deployed through DevStation (powers the Projects page + on-chain audit trail). |
| `ContractLabelRegistry` | Human-readable names for contracts, so Routebook shows labels instead of hex.                         |
| `TemplateRegistry`      | Community contract templates whose Solidity is stored on-chain (Marketplace, mainnet).                |
| `DevStationMarketplace` | Marketplace listings, purchases, per-deploy payments, tips and featuring (mainnet).                   |

All are Solidity 0.8.x and already compiled to `contracts/out/`. QIE mainnet
already has all four, and testnet the two registries; this page is for a new
instance.

---

## Security first

- Your private key goes in **`.env.local` only**: that file is gitignored. **Never** commit it or paste it anywhere.
- `deployment-output.json` (written after deploy) is also gitignored.
- Deploy to **testnet first**, verify the app works, then mainnet.

---

## 1. Add your funded key

Create / edit `.env.local` in the repo root:

```
PRIVATE_KEY=0xYOUR_TEST_FUNDED_PRIVATE_KEY
```

(The deployer needs a small amount of test QIE for gas: get it from the QIE faucet.)

## 2. (Optional) recompile

Artifacts are already committed, but to regenerate:

```
bun run contracts:compile
```

This writes `contracts/out/*.json` and `src/lib/abis/*.ts` (the ABIs the frontend imports).

## 3. Deploy to QIE Testnet (chain 1983)

```
bun run contracts:deploy --only ProjectRegistry --only ContractLabelRegistry
```

You must name what to deploy with `--only <Name>` (repeatable), or pass
`--all` for all four contracts (`ProjectRegistry`, `ContractLabelRegistry`,
`TemplateRegistry`, `DevStationMarketplace`) on a chain that has none of them
yet. There is no default: redeploying a contract a chain already uses gives it
a fresh, empty address and orphans everything recorded in the old one. The
script prints the list before it starts (and before the mainnet countdown).

It prints each address and the env lines to copy. Example output:

```
=== DONE: paste these into .env.local ===

VITE_PROJECT_REGISTRY_ADDRESS_TESTNET=0x....
VITE_LABEL_REGISTRY_ADDRESS_TESTNET=0x....
```

## 4. Paste the addresses into `.env.local`

```
VITE_PROJECT_REGISTRY_ADDRESS_TESTNET=0x....
VITE_LABEL_REGISTRY_ADDRESS_TESTNET=0x....
```

Restart `bun run dev`. The Projects page now shows **"Reading from on-chain ProjectRegistry"**, deployments from the Contract Editor are recorded on-chain, and label submissions write to the registry.

## 5. Deploy to QIE Mainnet (chain 1990)

When you're ready for mainnet (spends **real** QIE):

```
bun run contracts:deploy mainnet --only <Name>
```

There's an 8-second abort window before it broadcasts. QIE mainnet already
has all four contracts deployed (see [DEPLOYMENT.md](./DEPLOYMENT.md#registry-contract-addresses));
do not redeploy one unless you mean to move the app to a new, empty instance
of it. Then put the mainnet addresses in your production env (`.env.production` / host env vars) using the `VITE_*_MAINNET` keys the script prints.

---

## How the app behaves before vs after deploy

- **Before** (addresses unset): Projects + Labels fall back to local history and the registry-backed views are hidden; nothing crashes. (Built-in defaults point at DevStation's own deployments, so this only happens with an address set to empty on purpose or a new network.)
- **After** (addresses set): reads come from chain, writes send wallet transactions, with a localStorage mirror for instant UI.

No code change needed: it's all driven by the `VITE_*` env values.

---

## (Optional) QUSDC balance + DEX

- QUSDC's mainnet address is built in. `VITE_QUSDC_ADDRESS_MAINNET` / `VITE_QUSDC_ADDRESS_TESTNET` override it per network (testnet has no canonical QUSDC, so its balance stays hidden until one is set). Get the address from <https://docs.stable.qie.digital> or the explorer.
- `VITE_QIE_DEX_URL` defaults to the QIE DEX swap; override only if it changes.
