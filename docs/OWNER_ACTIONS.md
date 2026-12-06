# Owner actions

Fixes from the on-chain audit (2 December) that need a contract owner's or a
listing creator's key. The app works around each one where it can (described
under **In the app**). The calls themselves have to be made by the key holder:
nothing here has been sent.

Every address and value below was read from chain on 2 December with read-only
calls:

| Contract                 | Network     | Address                                      | Owner                                                              |
| ------------------------ | ----------- | -------------------------------------------- | ------------------------------------------------------------------ |
| DevStationMarketplace    | QIE Mainnet | `0x466b9b6b3f5da53f9564c96b292bbd4833dedc47` | `0x635bC297809df139473BB80538Dda168F2Ae0F0C` (also its `treasury`) |
| DevStationMarketplace    | QIE Testnet | `0x466b9b6b3f5da53f9564c96b292bbd4833dedc47` | `0x635bC297809df139473BB80538Dda168F2Ae0F0C` (also its `treasury`) |
| ContractLabelRegistry v3 | QIE Mainnet | `0x7bc15911584f9c3a741013f51b1a061eb43b42f3` | `0x635b…0F0C` (also its `autoLabeler`)                             |
| ContractLabelRegistry v3 | QIE Testnet | `0x7bc15911584f9c3a741013f51b1a061eb43b42f3` | `0x635b…0F0C` (also its `autoLabeler`)                             |
| ProjectRegistry          | QIE Testnet | `0x75d7b39bc827367c409e1a2bf805bd5f337ca27b` | none                                                               |

The marketplace and label registry were redeployed on 6 Dec 2026 because the
old deployer key (`0x598d…ebfd`) was exposed and the old marketplace treasury
could not be changed. Every listing was republished under its old id from
`0x635b…0F0C`, so that one wallet can make every listing call below. The new
marketplace's owner can redirect future fees with `setTreasury(address)`.

The examples use Foundry's `cast`. The explorer's "Write contract" tab works
just as well: connect the owner wallet and fill in the same arguments.

```sh
MAINNET=https://rpc5mainnet.qie.digital
TESTNET=https://rpc1testnet.qie.digital
MARKET_MAIN=0x466b9b6b3f5da53f9564c96b292bbd4833dedc47
MARKET_TEST=0x466b9b6b3f5da53f9564c96b292bbd4833dedc47
```

`update(id, price, active, metadataJson)` replaces the listing's
`metadataJson`. Read the current value first and pass it back unchanged:

```sh
cast call $MARKET_TEST "getListing(uint256)((address,uint96,uint64,uint64,uint64,uint64,uint8,uint8,uint8,bool,bool,bytes32,string,string,string))" 1 --rpc-url $TESTNET
# the last string in the tuple is metadataJson
```

---

## 0. Rotate the deployer key (urgent)

**Done for the contracts on 6 Dec 2026.** The marketplace and label registry
were redeployed on both networks from a new wallet, `0x635b…0F0C`, which owns
them and is the marketplace treasury; the old marketplaces' ownership was also
moved to it, and `0x598d…ebfd` was emptied. Still open: `SPONSOR_PRIVATE_KEY`
on Netlify is the old key, so the mainnet gas sponsor has no funds until it is
replaced with a new, dedicated wallet.

Before 3 December, the private key of `0x598d…ebfd` was committed in
`src/lib/agent/secrets.test.ts`, used there as a redaction test fixture. It is
gone from the current tree but is still in git history. Treat it as known to
anyone who has had access to the repository. The same key is
`SPONSOR_PRIVATE_KEY` on Netlify.

1. Make a new wallet offline. Keep its key out of the repository and out of chat.
2. Hand over each contract the old key owns. Each one is a two-step transfer:
   ```sh
   cast send <contract> "transferOwnership(address)" <NEW> --private-key <OLD> --rpc-url <rpc>
   cast send <contract> "acceptOwnership()" --private-key <NEW> --rpc-url <rpc>
   ```
   The contracts:
   - the Mainnet and Testnet marketplaces;
   - ContractLabelRegistry v3 on Mainnet. Also call `setAutoLabeler(<NEW>)` on it.
3. Withdraw what the old address is owed: `withdraw(address)` on each marketplace,
   once with `0x0000000000000000000000000000000000000000` (QIE) and once with the
   QUSDC token. Then move the remaining balance to the new wallet.
4. In Netlify, set `SPONSOR_PRIVATE_KEY` to the new key, keep it marked
   secret, and redeploy.

The marketplace's `treasury` is fixed at deploy (immutable) and stays the old
address. Fees keep collecting there until the marketplace is redeployed, so
withdraw them often, or redeploy with the new treasury.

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
cast send 0x7bc15911584f9c3a741013f51b1a061eb43b42f3 "approveLabel(address)" <contract> --rpc-url $MAINNET
```

If DevStation later labels deploys from a server signer, point the registry at
it with `setAutoLabeler(address)` (owner only). Its labels are then
pre-approved:

```sh
cast send 0x7bc15911584f9c3a741013f51b1a061eb43b42f3 "setAutoLabeler(address)" <server signer> --rpc-url $MAINNET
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

## 8. `SESSION_SECRET` is required in production

**Owner action.**

`SESSION_SECRET` signs the wallet grant cookie, the email-code hashes and,
when `GITHUB_SESSION_SECRET` is unset, the GitHub session. On a deployed site
without it, the server now refuses instead of making up a key per instance:

- signing in with a wallet answers 503 "unavailable";
- email codes (register, verify, reset) answer 503;
- GitHub sign-in cannot seal a session.

Before deploying this change, in Netlify (Site configuration, Environment
variables):

- Set `SESSION_SECRET` to at least 32 random bytes, for example the output of
  `openssl rand -hex 32`. Scope it to Functions, Production context.
- Leave it unchanged afterwards: rotating it signs every wallet out and
  invalidates outstanding email codes. That is the way to force everyone out.

Grants can also be revoked one wallet at a time now: signing out (or
disconnecting the wallet) calls `DELETE /api/access`, which bumps that
wallet's revocation epoch in Netlify Blobs (`access` store, `epoch/<wallet>`).
Every grant cookie signed before the bump stops working on every instance
within about 5 seconds.

## 9. Keep secrets out of deploy previews; pin the public origins (S15)

**Owner action.**

Deploy previews and branch deploys build code from pull requests. Any secret
they can read, a pull request can print or spend.

In Netlify, Site configuration, Environment variables: for each of these,
choose "Specific values for each deploy context" and give a value only to
Production (leave Deploy previews, Branch deploys and Local development empty):

- `SPONSOR_PRIVATE_KEY`
- `TESTNET_FAUCET_PRIVATE_KEY`
- `FORTYTWO_API_KEY` (and `OPENROUTER_API_KEY` / `AI_API_KEY` if set)
- `GITHUB_CLIENT_SECRET`, `GITHUB_SESSION_SECRET`
- `SESSION_SECRET`
- `RESEND_API_KEY`
- `STRIPE_SECRET_KEY`, `RUNNER_TOKEN` if set

Also check:

- Site configuration, Build and deploy, Deploy Previews: if the repository
  is public, do not build pull requests from forks without review (turn
  Deploy Previews off, or require approval where the plan offers it). Either
  way, keep the secrets above Production-only.
- Set `PUBLIC_ORIGINS` to
  `https://devstation.online,https://console.devstation.online,https://docs.devstation.online`.
  The hackathon host is trusted automatically when the console is listed and
  `VITE_ROOT_DOMAIN` is set. With it pinned, a wallet signature is only
  accepted for those hosts, whatever Host header a request carries.
- Team settings, Members: two-factor authentication on for everyone with
  deploy rights; remove members who no longer need access.
- Site configuration, Build hooks: delete hooks nobody uses. A hook URL
  deploys without a login.

## 10. HSTS now covers every subdomain (S12)

**Owner check.**

Pages and static files now send
`Strict-Transport-Security: max-age=31536000; includeSubDomains`. Once a
browser has seen it on `devstation.online`, it refuses plain HTTP on every
`*.devstation.online` name for a year.

- Before deploying, make sure no subdomain is served over HTTP only: a runner
  on its own machine, a mail-tracking CNAME, a staging box. Each must have a
  valid certificate. `curl -sI http://<name>.devstation.online` should
  redirect to `https://`.
- After deploying, check it is the value served:
  `curl -sI https://devstation.online | grep -i strict-transport`.
- `preload` is not set. Submitting the domain to hstspreload.org is a one-way
  step (removal takes months), so it is the owner's decision.

## 11. The script policy is report-only; what is left to enforce it (S12)

**Owner action, later.**

Enforced now on every page: `frame-ancestors`, `object-src 'none'`,
`base-uri 'self'`, `form-action 'self'`, and
`Cross-Origin-Opener-Policy: same-origin-allow-popups`.

`script-src` is still sent as `Content-Security-Policy-Report-Only`, now with
a per-request nonce and `'strict-dynamic'`. In a Chrome run against a
production build (console, editor compile, instant wallet, plugins,
hackathons, Remix plugin) it reported only two things:

1. zod 4 tries `new Function("")` once on load to see whether eval is
   allowed. It falls back when it is not, so this is noise. It can be
   silenced with `z.config({ jitless: true })`.
2. Plugin panels (and the App Builder preview) are `srcdoc` iframes. They
   inherit the page's policy, and their inline scripts carry no nonce, so an
   enforced policy would break them. They need the nonce added to their
   scripts, or to move to their own origin.

Until both are done, keep it report-only. Watch the function log for
`[devstation] csp report-only:` lines after each release; when the only lines
left are the two above (or none), move `script-src` into the enforced header
in `src/lib/security/frame-headers.ts`.

## 12. GitHub sign-in asks for the `repo` scope (S17)

**Owner decision.**

Connecting GitHub grants DevStation read and write access to all of the
person's repositories, private ones included, because OAuth Apps cannot ask
for less and still create private repositories. The Builder's account panel
now says so before the person connects. (The "Connect GitHub" link on an
app's page should show the same sentence: it is `GITHUB_SCOPE_NOTE` in
`src/lib/github-scope.ts`.)

To narrow it, replace the OAuth App with a GitHub App:

- Permissions: Contents read and write, Administration write (to create
  repositories), Metadata read. Nothing else.
- The person chooses which repositories it can reach when installing it.
- Its user tokens expire after 8 hours and come with a refresh token, so the
  session code needs a refresh step. That is a code change, not only a
  settings change.

Until then, in the OAuth App's settings at GitHub, keep the callback URL to
`https://console.devstation.online/api/github/callback` only.
