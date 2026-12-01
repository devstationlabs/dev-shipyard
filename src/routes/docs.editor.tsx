import { createFileRoute } from "@tanstack/react-router";
import { Code2 } from "lucide-react";
import {
  DocPage,
  H2,
  P,
  Bullets,
  Table,
  Callout,
  C,
  ConsoleLink,
  DocLink,
} from "@/components/docs/primitives";

export const Route = createFileRoute("/docs/editor")({
  head: () => ({ meta: [{ title: "Contract Editor · DevStation Docs" }] }),
  component: Editor,
});

function Editor() {
  return (
    <DocPage
      title="Contract Editor"
      icon={Code2}
      intro="Write, compile and deploy Solidity without leaving the browser. The compiler is the real solc, running in a worker, so what compiles here compiles anywhere."
    >
      <H2>What you can do</H2>
      <Bullets
        items={[
          "Write or paste a contract, and choose the compiler version.",
          "See errors and warnings inline, at the line they refer to.",
          "Deploy the compiled contract to the selected network through your wallet.",
          "Call the deployed contract's functions from the interaction panel.",
          "Drive it from the built-in terminal.",
        ]}
      />
      <P>
        Open it from <ConsoleLink to="/launchkit/editor">Contract Editor</ConsoleLink> in the
        sidebar, from a template, or from any code block that{" "}
        <DocLink to="/docs/ai">Code with AI</DocLink> writes.
      </P>

      <H2>Imports</H2>
      <P>
        Imports such as <C>@openzeppelin/contracts/token/ERC20/ERC20.sol</C> are fetched and
        resolved before compiling, so common libraries work without installing anything.
      </P>

      <H2>Terminal commands</H2>
      <Table
        head={["Command", "What it does"]}
        rows={[
          ["compile", "Compile the open contract."],
          ["solc <version>", "Switch the compiler version."],
          ["ls", "List the files in the editor."],
          ["cat <file>", "Print a file."],
          ["clear", "Clear the terminal."],
          [
            "test [Contract] [args…]",
            "Deploy the contract in an in-browser EVM and call every read function that takes no input. Constructor arguments are optional: an address defaults to the test account, a number to 1.",
          ],
          [
            "deploy [Contract] [args…]",
            "Deploy with your wallet: the deploy panel opens with the arguments filled in and the review screen appears.",
          ],
          [
            "verify <address> [Contract] [args…]",
            "Verify a deployed contract's source on the explorer, with the constructor arguments it was deployed with.",
          ],
          [
            'build "<what the app does>"',
            "Build a whole app from a sentence: the AI writes the contract, it is compiled and run in an in-browser EVM, you deploy it on QIE Testnet through the review screen, and a web app wired to it is generated, saved to My Apps and previewed.",
          ],
          ["preview", "Open the preview of the last app you built."],
          ["publish", "Put the last app you built online and print its link."],
          ["share", "Make a link that opens this project, ready to compile and deploy."],
          [
            "import <url>",
            "Bring in Solidity files from a public GitHub repository, folder or file, or open a share link.",
          ],
          [
            "plugins",
            "List plugins and their commands, such as qiedex price, qielend markets, qieid resolve <name.qie> and faucet drip.",
          ],
          ["help", "List the commands."],
        ]}
      />
      <P>
        Every command also works with the CLI&apos;s name in front, for example{" "}
        <C>devstation deploy</C>. Arguments with spaces go in quotes:{" "}
        <C>deploy MyToken &quot;My Token&quot; MTK 1000</C>.
      </P>

      <H2>Build an app from the terminal</H2>
      <P>
        <C>build &quot;a tip jar where fans send QIE and the owner withdraws&quot;</C> goes from the
        sentence to a running app:
      </P>
      <Bullets
        items={[
          "The AI writes one self-contained contract with no constructor arguments. It is compiled here, and if the compiler finds problems they go back to the AI, up to two times.",
          "The contract runs in an in-browser EVM: it must deploy, and its read functions must answer.",
          "The deploy panel opens on QIE Testnet and your wallet's review screen asks you to approve. Nothing is sent without it; reject it and the build stops, with the contract kept in the editor.",
          "A web app is generated for the deployed contract (the address and ABI are wired in by code), and the AI shapes it around what you asked for. If that step fails you still get the standard app, which works.",
          "The app is saved to My Apps and written to apps/<name>/ in the editor, and the preview opens. Type publish to put it online, or open it in My Apps to keep changing it with the AI.",
        ]}
      />

      <H2>Share and import</H2>
      <Bullets
        items={[
          "Share (in the toolbar, or the share command) saves a snapshot of your files and copies a link. Anyone who opens it gets their own copy, in a shared/ folder next to their files: nothing of theirs is overwritten.",
          "The link is made from the files themselves, so sharing the same project twice gives the same link.",
          "Import from GitHub (the GitHub button above the file list) takes a repository, folder or .sol file from a public repository. Solidity sources come in under github/<repo>/; tests, scripts and vendored libraries are left out, because their imports cannot be resolved in the browser.",
        ]}
      />

      <Callout tone="tip">
        To verify a contract that uses imports, the explorer needs a single flattened file. Compile
        it here first, then use the flattened source in the{" "}
        <DocLink to="/docs/verification">verification form</DocLink>.
      </Callout>
    </DocPage>
  );
}
