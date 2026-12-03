# Prompt for fixing Roots (QIE review, December)

Paste everything below the line into the AI working in the **Roots**
repository (the app builder at https://roots.devstation.online, deployed on
Vercel). It is self-contained.

---

You are working in the Roots repository: an AI app builder that turns a
sentence into a smart contract and a web app on the QIE blockchain. QIE
Blockchain reviewed the live site and asked for three fixes. Make all three,
verify them, and report back. Do not change anything else.

## Ground rules

- Work on a new branch named `qie-review-fixes`. Do not push to the main
  branch and do not deploy. Merging and deploying is the owner's decision.
- Never commit secrets, private keys, seed phrases or API keys. Never put a
  key in a browser-exposed variable (`NEXT_PUBLIC_*`, `VITE_*`,
  `PUBLIC_*` or similar). Do not print env var values in logs or output.
- Do not run deploy scripts and do not send transactions.
- Keep each fix in its own commit with a plain message, for example
  `Use rpc5mainnet as the default QIE Mainnet RPC`.
- Before you start, read the repository's README and any agent or
  contributor instructions (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`) and
  follow them.

## Fix 1: default QIE Mainnet RPC is rpc1mainnet; make it rpc5mainnet

QIE's official guidance (docs.qie.digital, "Access mainnet or testnet",
confirmed by the QIE team) puts `rpc5mainnet` first; it answers in about
0.3 s against about 1 s for rpc1 to rpc4.

Use exactly these values:

|                 | QIE Mainnet                                                                                                        | QIE Testnet                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Chain ID        | `1990` (hex `0x7c6`)                                                                                               | `1983` (hex `0x7bf`)                                                                                    |
| RPC, in order   | `https://rpc5mainnet.qie.digital/`, then `rpc1mainnet`, `rpc2mainnet`, `rpc3mainnet`, `rpc4mainnet` (same pattern) | `https://rpc1testnet.qie.digital/`, then `rpc2testnet` to `rpc5testnet`. **Never** `rpc6testnet` (down) |
| Explorer        | `https://mainnet.qie.digital`                                                                                      | `https://testnet.qie.digital`                                                                           |
| Native currency | QIE, 18 decimals                                                                                                   | QIE, 18 decimals                                                                                        |

Steps:

1. Find every place an RPC URL is defined or used:
   `grep -rniE "rpc[0-9]*(main|test)net\.qie\.digital|qie\.digital.*rpc|rpcUrls|jsonRpc|JsonRpcProvider|http\(" --exclude-dir={node_modules,.next,dist,build,.git}`.
   Include chain definitions (wagmi/viem `defineChain`, ethers providers,
   Hardhat/Foundry configs), server code, generated-app templates (the code
   Roots writes for users' apps), AI system prompts that mention an RPC,
   `.env.example`, and docs.
2. Put the mainnet default in **one** shared constant (for example
   `QIE_MAINNET_RPC_URLS` in the existing chain config module) with
   `rpc5mainnet` first and rpc1 to rpc4 behind it. Use it everywhere above.
   Where the library supports it, use fallback transport (viem
   `fallback([http(a), http(b), …])`, or ethers `FallbackProvider`) so a dead
   node does not break the app. Where only one URL fits (a wallet's
   `wallet_addEthereumChain` call, a generated Hardhat config), use
   `rpc5mainnet`.
3. If an env var overrides the RPC (for example `NEXT_PUBLIC_QIE_MAINNET_RPC`),
   keep it working: the override goes first, the official list after it.
   Check the Vercel project's env vars by **name** only; if one still points
   at rpc1mainnet, tell the owner to change it (do not change it yourself).
4. Templates and prompts for generated apps must also produce
   `rpc5mainnet` for mainnet, so new apps are right too.
5. Afterwards,
   `grep -rn "rpc1mainnet" --exclude-dir={node_modules,.next,dist,build,.git}`
   should only show it as a fallback entry after rpc5mainnet.

## Fix 2: remove every "audited" claim

Schedule A item 15: Roots must not claim that it, its templates, or the code
it generates are audited. QIE saw it in the headline, the LaunchKit blurb and
the template copy.

1. Search case-insensitively, including UI copy, metadata, OG images text,
   AI prompts, template descriptions, JSON data, markdown and tests:
   `grep -rniE "audit|security[- ]reviewed|battle[- ]tested|secure by default|bank[- ]grade|guaranteed safe" --exclude-dir={node_modules,.next,dist,build,.git}`.
2. Remove or reword each claim. Suggested wording:
   - Headline: drop the word, e.g. "Idea to a live app on QIE in minutes".
   - LaunchKit blurb / template copy: "Built on OpenZeppelin library
     contracts. Reviewed by AI, not independently audited. Read the code
     before it holds real value."
   - Do not replace "audited" with another assurance word ("verified",
     "secure", "safe"). "Verified" is fine **only** for explorer source
     verification, and then say "source verified on the explorer".
3. AI prompts: add a rule to the system prompts that write contracts or app
   copy: _Never describe generated code as "audited", "secure" or "safe for
   mainnet"; it is reviewed by AI, not independently audited._ Also reword
   any "use audited OpenZeppelin contracts" to "use OpenZeppelin v5 library
   contracts", so the model does not echo the word.
4. A plain disclaimer such as "not independently audited" may stay.
5. Check the page `<title>`, meta description, Open Graph and Twitter tags,
   `manifest.json`, the README, and any images with baked-in text (list those
   for the owner if you cannot edit them).

## Fix 3: GitHub link in the footer points at the wrong account

The footer links to `linoxbt/dev-shipyard`. The canonical repository is
`https://github.com/devstationlabs/dev-shipyard`; it will move to the
**QIBlockchain** organisation at handover.

1. `grep -rniE "linoxbt|github\.com/[^\"' )]+" --exclude-dir={node_modules,.next,dist,build,.git}`
   and fix every link to the DevStation source (footer, header, docs, README,
   `package.json` `repository`/`homepage`, install instructions).
2. Read the URL from one setting with a default, for example
   `NEXT_PUBLIC_SOURCE_REPO` (owner/name, not a secret) defaulting to
   `devstationlabs/dev-shipyard`. Build the link as
   `https://github.com/${repo}`. That way the handover is an env change, not
   a code change.
3. The CLI installer is `curl -fsSL https://console.devstation.online/install.sh | sh`.
   If Roots shows install instructions, use exactly that and nothing else.

## Verify

1. Run the project's lint, typecheck, tests and production build (look in
   `package.json` scripts). All must pass. Add or update a test that pins
   the mainnet RPC order (rpc5mainnet first) if there is a chain config test.
2. Run the greps from each fix again and paste their output in your report.
3. Start the app locally and check:
   - the home page headline, the LaunchKit section and the template pages show
     no "audited" claim;
   - the footer GitHub link opens `https://github.com/devstationlabs/dev-shipyard`;
   - in the browser devtools Network tab, mainnet reads go to
     `rpc5mainnet.qie.digital` (a quick check: open a mainnet app or the
     network switcher and watch the requests).
4. Generate one sample app from a sentence and check its generated code uses
   `rpc5mainnet` for mainnet and its copy says nothing about audits.

## Report back

Give a short report with:

- the branch name and the commits (one per fix);
- every file changed, one line each on why;
- the grep output after the fixes;
- lint, typecheck, test and build results;
- anything you could not change (for example images with baked-in text, or a
  Vercel env var that still points at rpc1mainnet) and what the owner must do.
