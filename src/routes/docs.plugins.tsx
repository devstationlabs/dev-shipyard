import { createFileRoute } from "@tanstack/react-router";
import { Puzzle } from "lucide-react";
import {
  DocPage,
  H2,
  P,
  Bullets,
  Table,
  Callout,
  C,
  Code,
  ConsoleLink,
} from "@/components/docs/primitives";
import { CONSOLE_ORIGIN } from "@/lib/site-hosts";

export const Route = createFileRoute("/docs/plugins")({
  head: () => ({ meta: [{ title: "Plugins · DevStation Docs" }] }),
  component: Plugins,
});

const MANIFEST = `{
  "manifest": 1,
  "id": "mytool",
  "name": "My tool",
  "version": "1.0.0",
  "publisher": "Your team",
  "description": "What it does, in a sentence or two.",
  "homepage": "https://mytool.example",
  "badge": "MT",
  "networks": [1990],
  "permissions": ["wallet", "editor", "terminal"],
  "contracts": [
    { "chainId": 1990, "address": "0x…", "name": "MyTool Vault",
      "about": "Holds deposits.", "calls": { "deposit": "Deposits the amount shown." } }
  ],
  "ai": { "context": "How to call MyTool from Solidity, with its addresses." },
  "snippets": [
    { "name": "MyTool interface", "path": "IMyTool.sol", "code": "// SPDX-License-Identifier: MIT\\n…" }
  ],
  "commands": [
    { "name": "status", "usage": "mytool status", "about": "Show the vault's state." }
  ],
  "panel": { "url": "https://mytool.example/devstation/panel.html" }
}`;

const PANEL = `<script src="${CONSOLE_ORIGIN}/plugins/sdk.js"></script>
<button id="go">Deposit 1 QIE</button>
<script>
  const VAULT = "0x…";
  const ABI = [{ type: "function", name: "deposit", stateMutability: "payable",
                 inputs: [], outputs: [] }];

  DevStation.onContext((ctx) => {
    // ctx.account, ctx.chainId, ctx.theme ("dark" | "light")
  });

  document.getElementById("go").onclick = async () => {
    const hash = await DevStation.write({
      chainId: 1990, address: VAULT, abi: ABI, functionName: "deposit",
      args: [], value: DevStation.parse("1"),   // 1 QIE in wei
    });
    const receipt = await DevStation.wait({ chainId: 1990, hash });
  };

  DevStation.command("status", async (args, io) => {
    await io.print("All good", "success");
  });
</script>`;

function Plugins() {
  return (
    <DocPage
      title="Plugins"
      icon={Puzzle}
      intro="Plugins bring QIE's tools into DevStation: QIEDEX, QIELend, QIE ID and the testnet faucet come built in, and any team can add its own without changing DevStation."
    >
      <H2>What a plugin adds</H2>
      <Bullets
        items={[
          "A panel beside the editor (the Plugins button), and on the Plugins page.",
          "Terminal commands: qiedex price, qielend markets, qieid resolve alice.qie, faucet drip.",
          "Contract code to add to the editor: interfaces and examples with the right addresses.",
          "Context for DevStation's AI, so it writes code that calls the tool correctly.",
          "For official plugins, names on the review screen: a swap shows as QIEDEX Router, not an unknown contract.",
        ]}
      />
      <P>
        Manage them at <ConsoleLink to="/launchkit/plugins">Plugins</ConsoleLink>: switch any off,
        open its panel, add its code. In the editor terminal, <C>plugins</C> lists every command.
      </P>

      <H2>The official plugins</H2>
      <Table
        head={["Plugin", "What it does", "Network"]}
        rows={[
          [
            "QIEDEX",
            "Live quotes and swaps on QIE's exchange; the router interface and a swapper example.",
            "Mainnet",
          ],
          [
            "QIELend",
            "Market rates, your positions; supply, withdraw, borrow, repay; the lending interfaces.",
            "Mainnet",
          ],
          [
            "QIE ID",
            ".qie name to address and back, as QIE documents it; a Solidity library to resolve names.",
            "Mainnet",
          ],
          [
            "Testnet faucet",
            "Your test QIE, 1 test QIE from DevStation when you run low, QIE's faucet page.",
            "Testnet",
          ],
        ]}
      />

      <H2>How a plugin is kept in its place</H2>
      <Bullets
        items={[
          "Its panel runs in a sandboxed frame on its own origin: it cannot read DevStation's pages, your files, your keys or your storage.",
          "It talks to DevStation only through the SDK below. Each call is checked against the permissions you granted when you added it; you can untick any of them.",
          "It cannot sign anything or send raw transactions. It asks for a contract call, which goes to your wallet like any other DevStation transaction: decoded on the review screen, for you to approve or reject.",
          "Files it adds go in plugins/<its id>/ in the editor, never over your own.",
          "Only official plugins name contracts on the review screen. A plugin added by URL is marked Unreviewed everywhere it appears, and its AI context is given to the AI as reference material, not instructions.",
        ]}
      />

      <H2>Add a plugin by URL</H2>
      <P>
        On the Plugins page, paste the URL of the plugin&apos;s manifest. You see who publishes it
        and what it asks to do before anything is added. Partners can link straight to that screen:{" "}
        <C>{CONSOLE_ORIGIN}/launchkit/plugins?install=&lt;manifest URL&gt;</C>. To try it, add the
        example plugin: <C>{CONSOLE_ORIGIN}/plugins/example/devstation-plugin.json</C>.
      </P>

      <H2>Build a plugin</H2>
      <P>
        A plugin is a JSON manifest. Host it anywhere that allows cross-origin requests (GitHub
        Pages and raw.githubusercontent.com do). Every field but the first seven is optional.
      </P>
      <Code language="json" code={MANIFEST} />
      <Table
        head={["Field", "Meaning"]}
        rows={[
          ["id", "2–32 lowercase letters, digits and -. Also its terminal prefix: mytool status."],
          ["networks", "1983 (QIE Testnet) and/or 1990 (QIE Mainnet)."],
          ["permissions", "What the panel may ask for: wallet, editor, terminal, faucet."],
          ["contracts", "Your contracts, with a sentence per function for the review screen."],
          ["ai.context", "Up to 6,000 characters the AI gets when your plugin is on."],
          ["snippets", "Solidity (.sol) or Markdown files people can add to the editor."],
          ["commands", "Terminal commands. Your panel runs them, so they need a panel."],
          [
            "panel",
            '{ "url": "https://…" } for a page you host, or { "html": "…" } inline (the SDK is added for you).',
          ],
        ]}
      />

      <H2>The panel and the SDK</H2>
      <P>
        Your panel is an ordinary web page. Include the SDK and use <C>window.DevStation</C>:
      </P>
      <Code language="html" code={PANEL} />
      <Table
        head={["Call", "Returns", "Needs"]}
        rows={[
          ["DevStation.context()", "{ account, chainId, theme, plugin, permissions }", ""],
          ["DevStation.onContext(fn)", "Called now and whenever the wallet or network changes", ""],
          [
            "DevStation.read({ chainId, address, abi, functionName, args })",
            "The result; big numbers as decimal strings",
            "",
          ],
          ["DevStation.balance({ chainId, address? })", "Wei, as a decimal string", ""],
          [
            "DevStation.write({ chainId, address, abi, functionName, args, value })",
            "The transaction hash, after the review screen",
            "wallet",
          ],
          [
            "DevStation.simulate({ chainId, address, abi, functionName, args, value })",
            "What the write would return from the connected wallet, without sending it (or its revert)",
            "wallet",
          ],
          [
            "DevStation.wait({ chainId, hash })",
            "{ status, blockNumber, contractAddress, logs }",
            "",
          ],
          ["DevStation.writeFile(path, content)", "Where it landed: plugins/<id>/<path>", "editor"],
          ["DevStation.print(text, status)", "Prints in the editor terminal", "terminal"],
          [
            "DevStation.command(name, async (args, io) => …)",
            "Handles a terminal command",
            "terminal",
          ],
          [
            "DevStation.drip()",
            "{ ok, message, txHash }: 1 test QIE for the connected wallet",
            "faucet",
          ],
          ["DevStation.open(url)", "Opens an https page in a new tab", ""],
          ["DevStation.format(wei, decimals) / parse(amount, decimals)", "Amount helpers", ""],
        ]}
      />
      <Callout tone="tip">
        Pass large numbers as decimal strings (&quot;1000000000000000000&quot;), not JS numbers,
        which lose precision past 2^53. Write transactions switch the wallet to the right network
        first if needed.
      </Callout>

      <H2>Get listed</H2>
      <P>
        Anyone can add your plugin by URL from the start. To appear on the Plugins page for
        everyone, submit the manifest URL with the form at the bottom of{" "}
        <ConsoleLink to="/launchkit/plugins">Plugins</ConsoleLink>. DevStation reviews it and lists
        it; your code stays on your host.
      </P>
    </DocPage>
  );
}
