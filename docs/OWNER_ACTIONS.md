# Owner actions

Fixes from the on-chain audit (2 December) that need a contract owner's or a
listing creator's key. The app works around each one where it can (described
under **In the app**). The calls themselves have to be made by the key holder:
nothing here has been sent.

Every address and value below was read from chain on 2 December with read-only
calls:

| Contract                 | Network     | Address                                      | Owner                                        |
| ------------------------ | ----------- | -------------------------------------------- | -------------------------------------------- |
| DevStationMarketplace    | QIE Mainnet | `0xeeae4de6198cbcc837240115e86554c6968ba51d` | `0x598d38471923034972FABf42D8eaBc60AE32ebfd` |
| DevStationMarketplace    | QIE Testnet | `0xec783dbd04509faa96c7edbf26c681408201cd2f` | `0x598d38471923034972FABf42D8eaBc60AE32ebfd` |
| ContractLabelRegistry v3 | QIE Mainnet | `0xb6075e4cad1f7e7e779e49dcf7df08949797ed81` | `0x598d…ebfd` (also its `autoLabeler`)       |
| ContractLabelRegistry v1 | QIE Testnet | `0x177294293e6e785a83e036a95de1697e3cc04748` | `0x043E9c8812888766f9a6E6dC5ebCd76235736E14` |
| ProjectRegistry          | QIE Testnet | `0x75d7b39bc827367c409e1a2bf805bd5f337ca27b` | none                                         |

Listings #1, #2, #9 and #10, on both networks, were created by `0x598d…ebfd`,
so that one key can make every listing call below.

The examples use Foundry's `cast`. The explorer's "Write contract" tab works
just as well: connect the owner wallet and fill in the same arguments.

```sh
MAINNET=https://rpc5mainnet.qie.digital
TESTNET=https://rpc1testnet.qie.digital
MARKET_MAIN=0xeeae4de6198cbcc837240115e86554c6968ba51d
MARKET_TEST=0xec783dbd04509faa96c7edbf26c681408201cd2f
```

`update(id, price, active, metadataJson)` replaces the listing's
`metadataJson`. Read the current value first and pass it back unchanged:

```sh
cast call $MARKET_TEST "getListing(uint256)((address,uint96,uint64,uint64,uint64,uint64,uint8,uint8,uint8,bool,bool,bytes32,string,string,string))" 1 --rpc-url $TESTNET
# the last string in the tuple is metadataJson
```

---

## 1. Take down the testnet copies of paid Mainnet templates (S9)

**Owner action.**

Testnet #1 (Stablecoin Invoices, 5 test QIE) and #2 (TokenVesting, 10 test
QIE) carry exactly the same files (same `contentHash`) as Mainnet #1 (5 QUSDC)
and #2 (10 QIE). Test QIE is free, so buying the testnet copy used to unlock
the paid Mainnet template.

**In the app** (`src/lib/marketplace/mainnet-only.ts`):

- The file server refuses to store or serve a non-Mainnet listing's files when
  an active, visible, paid Mainnet listing has the same content hash. It
  answers "This template is sold on QIE Mainnet".
- A wallet that has access to the Mainnet listing (its buyers and its creator)
  still gets the files.
- The catalog leaves these testnet listings out. Their own page says "Mainnet
  only" and links to the Mainnet listing.

Deactivate them on chain (creator key, testnet), keeping price and metadata:

```sh
cast send $MARKET_TEST "update(uint256,uint96,bool,string)" 1 5000000000000000000  false '<metadataJson of #1>' --rpc-url $TESTNET
cast send $MARKET_TEST "update(uint256,uint96,bool,string)" 2 10000000000000000000 false '<metadataJson of #2>' --rpc-url $TESTNET
```

Inactive listings can no longer be bought. Anyone who already bought them
keeps the purchase record, but the file server still refuses them: they paid
test QIE.

## 2. Remove the junk Mainnet listings #9 and #10 ("lopewm")

**Owner action.**

Mainnet #9 and #10 are both named "lopewm", free and active, and have the same
content hash (`0x08da2e30…`). They look like publish-flow test leftovers.

Choose one:

```sh
# as their creator: deactivate (keeps metadata; pass it back unchanged)
cast send $MARKET_MAIN "update(uint256,uint96,bool,string)" 9  0 false '<metadataJson of #9>'  --rpc-url $MAINNET
cast send $MARKET_MAIN "update(uint256,uint96,bool,string)" 10 0 false '<metadataJson of #10>' --rpc-url $MAINNET

# or as the marketplace owner: hide them by moderation
cast send $MARKET_MAIN "moderate(uint256,bool)" 9  true --rpc-url $MAINNET
cast send $MARKET_MAIN "moderate(uint256,bool)" 10 true --rpc-url $MAINNET
```

Either one takes them out of the catalog.

## 3. Per-deploy pricing only charges once (B10)

**Owner action: contract change.**

The first `recordDeploy(id)` from a wallet grants it the listing for good
(`_grant`, then `hasAccess` is true). So "per deploy" is really "one payment
unlocks the files". DevStation asks again each time it starts a deploy, but
nothing on chain enforces that.

**In the app**:

- The listing page and the sell page say "one payment unlocks the files".
- A wallet that already has the files gets the template compiled in the
  browser before it is charged. A template that does not compile is never
  paid for.
- A first-time buyer's files unlock only on payment, so they cannot be checked
  first. The button says "Pay … to unlock and deploy".

To make the fee really per deploy, the marketplace needs a new version, for
example:

- `recordDeploy` does not `_grant`.
- Files for `MODEL_PER_DEPLOY` listings are served against a fresh
  `DeployRecorded` event per deploy, or the contract deploys the template
  itself (a factory that takes the creation code and the fee in one call), so
  paying and deploying are one transaction.

Until then, keep `MODEL_PER_DEPLOY` off for new listings or price them as
one-time.

## 4. Label overwrites by the contract's creator (M4)

**Owner action: contract change. The runbook entry is the only change here.**

`ContractLabelRegistry.submitLabel` lets only the label's current submitter,
the registry owner or the `autoLabeler` overwrite a label. The person who
deployed a contract cannot correct a label someone else put on it first.

**In the app**:

- Routebook and the explorer pages read `getLabel` on Mainnet and fall back to
  the explorer only when the chain cannot be read.
- The false "deployer override" claim is gone.
- A label that is not approved is shown as "community" and is never used as a
  contract's identity on the review screen.

Contract change for the next registry version: in `submitLabel`, also accept
`msg.sender` when it is the contract's own `owner()` (a `try`/`staticcall`
that ignores contracts without one), or record each deployer through the
`autoLabeler` when DevStation deploys and accept that address.

Until then, the registry owner can fix a bad label directly: call `submitLabel`
from `0x598d…ebfd` (owner calls always overwrite), or leave it unapproved so it
stays marked "community".

## 5. `autoLabeler` (B1)

**Owner action, as needed.**

User wallets now always send `autoLabeled = false`, because v3 reverts
"Not authorized to auto-label" for anyone else. So labels from DevStation
deploys arrive as community labels until the owner approves them:

```sh
cast send 0xb6075e4cad1f7e7e779e49dcf7df08949797ed81 "approveLabel(address)" <contract> --rpc-url $MAINNET
```

If DevStation later labels deploys from a server signer, point the registry at
it with `setAutoLabeler(address)` (owner only). Its labels are then
pre-approved:

```sh
cast send 0xb6075e4cad1f7e7e779e49dcf7df08949797ed81 "setAutoLabeler(address)" <server signer> --rpc-url $MAINNET
```

## 6. Redeploy the testnet ProjectRegistry and ContractLabelRegistry for shanghai (B8)

**Owner action.**

QIE's EVM has no MCOPY (`0x5e`). Scanning the deployed bytecode (skipping PUSH
data and the metadata) finds:

| Contract                                    | MCOPY |
| ------------------------------------------- | ----- |
| Testnet ProjectRegistry `0x75d7…a27b`       | 1     |
| Testnet ContractLabelRegistry `0x1772…4748` | 1     |
| Testnet DevStationMarketplace               | 0     |
| Every Mainnet contract                      | 0     |

Any call that reaches that MCOPY reverts with "invalid opcode 0x5e":
`getDeployments` on the ProjectRegistry, and the string-returning label views
on the LabelRegistry. Writes still work.

**In the app**:

- Projects, profiles and the leaderboard rebuild each wallet's list from its
  `recordDeployment` transactions.
- Testnet labels are rebuilt from `submitLabel` and `approveLabel`
  transactions. The capability map (`src/lib/onchain/capabilities.ts`) marks
  testnet's label views as unreadable.
- Both rely on the explorer.

Redeploy both from the repository, which compiles for shanghai (a test fails if
any artifact contains MCOPY):

```sh
bun run scripts/compile.ts
bun run scripts/deploy.ts --only ProjectRegistry --only ContractLabelRegistry   # testnet is the default
```

Then:

- Set `VITE_PROJECT_REGISTRY_ADDRESS_TESTNET` and
  `VITE_LABEL_REGISTRY_ADDRESS_TESTNET` to the new addresses.
- Re-record `src/lib/onchain/deployed-selectors.json` with
  `bun run scripts/record-deployed-selectors.ts`.
- Update the testnet entry in `capabilities.ts`: the new label registry is v3,
  with `autoLabeler`, a page read, and string views that work.

Testnet history in the old registries is not carried over.

---

# Server audit (3 December)

Settings and steps from the server-side audit that only the site's owner can
do: in the Netlify dashboard, at the AI provider or at GitHub. The code side of
each finding is already in the repository.

## 7. A spend cap at the AI provider (S3)

**Owner action.**

The AI proxy (`/api/ai`) now meters tokens and refuses a wallet, a network or
everyone once the day's budget is spent. Those counters fail open when Netlify
Blobs is unavailable, so the provider must be the last line:

- At Fortytwo (the provider `FORTYTWO_API_KEY` belongs to), set a monthly
  spend limit or a prepaid balance with auto-recharge off. If the key is ever
  moved to OpenRouter, set the key's credit limit there (Keys, then Edit, then
  Credit limit).
- Optional, in Netlify (Site configuration, Environment variables):
  - `AI_MAX_TOKENS`: output ceiling per reply, default 16384. Raise it only if
    the App Builder reports replies cut off mid-file; the provider allows up
    to 235929.
  - `AI_MAX_INPUT_CHARS`: system prompt plus messages, default 200000.
  - `AI_TOKENS_PER_WALLET_DAY`: default 400000.
  - `AI_TOKENS_GLOBAL_DAY`: default 20000000. Set it below what the provider
    cap allows for a day.
  - `USAGE_CAP_TOKENS_IP`: tokens for one network (an IPv6 /64), default
    4000000, sized for a venue behind one address.
