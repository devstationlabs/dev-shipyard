# Live mainnet proof: runbook

QIE asked for live, end-to-end proof on **QIE Mainnet (chain 1990)** of three
things, plus a written Schedule A checklist (`SCHEDULE_A_CHECKLIST.md`):

1. Publishing a marketplace listing.
2. A `.qie` ID showing on the dashboard.
3. The 5-minute idea-to-live-app recording.

These steps need a person with a funded mainnet wallet. They cannot be done by
CI or by an AI agent. Record each run in one take (screen and audio). Write
every transaction hash and URL into the evidence table at the end.

## Before you start

- **A mainnet wallet with a little QIE for gas.** About 1 QIE covers all three
  runs. In the console, open the wallet dialog and choose **Import Seed
  Phrase**, or create a password wallet and send QIE to it. Never paste a seed
  phrase into chat, a document or a recording.
- **A `.qie` name for that wallet.** Claim one at https://id.qie.digital and
  set it as the wallet's default name. It must resolve forward to the same
  wallet, as QIE documents. For QIE Hackathon 4 payouts the name also needs
  KYC completed at id.qie.digital, but the dashboard proof does not.
- **Network: QIE Mainnet.** In the console, switch the network to QIE Mainnet
  (top bar). Explorer: https://mainnet.qie.digital.
- **Marketplace contract on mainnet:** `DevStationMarketplace` at
  `0xeeae4de6198cbcc837240115e86554c6968ba51d` (docs/OWNER_ACTIONS.md).

## 1. Publish a marketplace listing on mainnet (about 2 minutes)

1. Open https://console.devstation.online/launchkit/marketplace/sell with the
   network set to **QIE Mainnet**.
2. Choose a kind (for example **Template**), give it a name, a short
   description and a price (a free listing is fine), and add the files.
3. Click **Publish**. DevStation's approval screen shows the contract
   (`DevStationMarketplace`), the network (QIE Mainnet) and the fee. Approve.
4. Wait for the confirmation. The listing opens at
   `/launchkit/marketplace/<id>`.
5. Open the transaction on https://mainnet.qie.digital/tx/<hash> and show:
   status Success, `to` = the marketplace contract, and chain QIE Mainnet.
6. Optional, from a second wallet: buy or claim the listing, then download it
   from **Library** to show the full loop.

Capture the listing URL, the publish transaction hash and the explorer link.

## 2. A `.qie` ID on the dashboard (about 1 minute)

1. With the wallet that owns the `.qie` name connected, open
   https://console.devstation.online/activity (the **Dashboard**).
   `/dashboard` redirects there.
2. The header shows the `.qie` name instead of the `0x…` address. The same
   name appears in the wallet menu, on your published listing's byline and on
   the leaderboard.
3. On camera, open https://mainnet.qie.digital/address/<wallet> to show it is
   the same wallet. Then open the name on https://id.qie.digital to show it
   resolves to that wallet.

DevStation resolves names with QIE's official contracts, in the order QIE
documents:

- the default name, `0x76ec…171E` `resolve(address)`;
- else the free name, `0x1D69…f62e` `userDomain(address)`;
- either way, verified forward through the record stores.

## 3. The 5-minute idea-to-live-app recording

Start a visible timer at 0:00 on screen, or keep the system clock in frame,
and do it in one take.

| Time  | Step                                                                                                                                                           |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00  | Open https://console.devstation.online/agent. Type one sentence describing the app, e.g. "A tip jar where fans tip a creator in QIE and see the last 10 tips". |
| ~0:30 | The Coding Agent writes the contract and the app. Show the generated files briefly.                                                                            |
| ~1:30 | Deploy the contract to **QIE Mainnet** from the Coding Agent; approve on the DevStation approval screen. Show the deploy transaction.                          |
| ~2:30 | Publish the app; it gets its own live URL.                                                                                                                     |
| ~3:30 | Open the live URL in a fresh browser window, connect a wallet and make one real transaction (a tip). Show it on mainnet.qie.digital.                           |
| <5:00 | Stop the timer on the live app showing the new tip.                                                                                                            |

The Coding Agent runs on DevStation's QIE settings (rpc5mainnet first) and
makes no "audited" claims. The recording must match what QIE sees live.

## Evidence table (fill in and send with the recording)

| Proof                                    | URL                                | Transaction hash | Explorer link                 | Date |
| ---------------------------------------- | ---------------------------------- | ---------------- | ----------------------------- | ---- |
| Marketplace listing published (mainnet)  |                                    |                  |                               |      |
| Marketplace purchase/download (optional) |                                    |                  |                               |      |
| `.qie` ID on dashboard (wallet + name)   | console.devstation.online/activity | n/a              | mainnet.qie.digital/address/… |      |
| Idea-to-live-app: contract deploy        |                                    |                  |                               |      |
| Idea-to-live-app: live app URL           |                                    | n/a              |                               |      |
| Idea-to-live-app: first user transaction |                                    |                  |                               |      |
| Recording file / link (length ≤ 5:00)    |                                    | n/a              | n/a                           |      |
