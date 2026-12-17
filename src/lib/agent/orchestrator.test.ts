import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockProvider } from "./providers";
import { Orchestrator, costOf, partialTurn, type AgentEvent } from "./orchestrator";
import { Workspace } from "./workspace";
import { EMPTY_USAGE } from "./providers";

// The whole loop, offline. This is what the mock provider is for: every part
// of the agent except the model's judgement runs deterministically here.

const dirs: string[] = [];
function ws(files: Record<string, string> = {}): Workspace {
  const root = mkdtempSync(join(tmpdir(), "orch-"));
  dirs.push(root);
  const w = new Workspace(root);
  for (const [p, c] of Object.entries(files)) w.write(p, c);
  return w;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const GREET = `function greet(name) {
  return "Hello, " + name + "!";
}
`;

describe("the agent loop", () => {
  it("goes on after a reply cut off at the output limit, instead of calling it done", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      { text: "", stopReason: "max_tokens" },
      {
        text: "Writing the game in parts.",
        toolCalls: [
          { id: "1", name: "write_file", input: { path: "game.js", content: "let t=1;" } },
        ],
      },
      { text: "The tower defense game is built." },
    ]);
    const events: AgentEvent[] = [];
    const result = await new Orchestrator({
      provider,
      workspace,
      autonomy: "autonomous",
      requestApproval: async () => true,
      onEvent: (e) => events.push(e),
    }).run("build the game");
    expect(provider.turnsUsed).toBe(3);
    expect(result.filesChanged).toContain("game.js");
    expect(result.summary).toBe("The tower defense game is built.");
    expect(events.some((e) => e.kind === "retry")).toBe(true);
    // The model is told why, in so many words.
    expect(JSON.stringify(provider.calls[1].messages)).toContain("cut off at the output limit");
  });

  it("never says Done for a turn where the model produced nothing", async () => {
    const provider = new MockProvider([{ text: "" }]);
    const result = await new Orchestrator({
      provider,
      workspace: ws(),
      autonomy: "autonomous",
      requestApproval: async () => true,
    }).run("build the game");
    expect(provider.turnsUsed).toBe(3);
    expect(result.summary).not.toBe("Done.");
    expect(result.summary).toContain("nothing was built");
  });

  it("says what it is doing between batches, and never lets the wallet key out", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      {
        text: "Setting up a deployer wallet first.",
        toolCalls: [{ id: "1", name: "create_wallet", input: {} }],
      },
      {
        text: "Checking what was saved.",
        toolCalls: [
          { id: "2", name: "run_shell", input: { command: "cat .devstation/wallet.json" } },
        ],
      },
      { text: "The wallet is ready." },
    ]);
    const events: AgentEvent[] = [];
    await new Orchestrator({
      provider,
      workspace,
      autonomy: "autonomous",
      requestApproval: async () => true,
      onEvent: (e) => events.push(e),
    }).run("set up a wallet");

    expect(events.filter((e) => e.kind === "narration").map((e) => e.message)).toEqual([
      "Setting up a deployer wallet first.",
      "Checking what was saved.",
    ]);
    const key = JSON.parse(readFileSync(join(workspace.root, ".devstation", "wallet.json"), "utf8"))
      .privateKey as string;
    const bare = key.slice(2);
    expect(JSON.stringify(events)).not.toContain(bare);
    expect(JSON.stringify(provider.calls)).not.toContain(bare);
    const wallet = events.find((e) => e.tool === "create_wallet" && e.kind === "step.completed");
    expect(wallet?.message).toMatch(/^Deployer wallet 0x[0-9a-fA-F]{40}$/);
  });

  it("funds the deployer wallet through the host when it can", async () => {
    const workspace = ws();
    const asked: string[] = [];
    const provider = new MockProvider([
      { text: "", toolCalls: [{ id: "1", name: "create_wallet", input: {} }] },
      { text: "Deployed." },
    ]);
    await new Orchestrator({
      provider,
      workspace,
      autonomy: "autonomous",
      requestApproval: async () => true,
      fundWallet: async (address) => {
        asked.push(address);
        return "DevStation sent it 2 test QIE on QIE Testnet; it has arrived.";
      },
    }).run("deploy it");

    const address = JSON.parse(
      readFileSync(join(workspace.root, ".devstation", "wallet.json"), "utf8"),
    ).address as string;
    expect(asked).toEqual([address]);
    const toolResult = JSON.stringify(provider.calls.at(-1));
    expect(toolResult).toContain(`Made the deployer wallet ${address}.`);
    expect(toolResult).toContain("DevStation sent it 2 test QIE");
  });

  it("sends nothing on QIE Mainnet and says how to get real QIE instead", async () => {
    const workspace = ws();
    const asked: string[] = [];
    const provider = new MockProvider([
      {
        text: "",
        toolCalls: [{ id: "1", name: "create_wallet", input: { network: "mainnet" } }],
      },
      { text: "Waiting for funds." },
    ]);
    await new Orchestrator({
      provider,
      workspace,
      autonomy: "autonomous",
      requestApproval: async () => true,
      fundWallet: async (address) => {
        asked.push(address);
        return "sent test QIE";
      },
    }).run("deploy it to mainnet");

    expect(asked).toEqual([]);
    const toolResult = JSON.stringify(provider.calls.at(-1));
    expect(toolResult).toContain("QIE Wallet app");
    expect(toolResult).toContain("exchange");
    expect(toolResult).toContain("Do not offer QIE Testnet");
    expect(toolResult).not.toContain("sent test QIE");
  });

  it("reads a file, patches it, and reports what it did", async () => {
    const workspace = ws({ "greet.js": GREET });
    const provider = new MockProvider([
      {
        text: "Let me look.",
        toolCalls: [{ id: "1", name: "read_file", input: { path: "greet.js" } }],
      },
      {
        text: "Adding the guard.",
        toolCalls: [
          {
            id: "2",
            name: "edit_file",
            input: {
              path: "greet.js",
              patch: `@@ -1,2 +1,3 @@\n function greet(name) {\n+  if (!name) throw new Error("name is required");\n   return "Hello, " + name + "!";`,
            },
          },
        ],
      },
      { text: "Added a guard for an empty name." },
    ]);

    const events: AgentEvent[] = [];
    const result = await new Orchestrator({
      provider,
      workspace,
      onEvent: (e) => events.push(e),
    }).run("make greet throw on empty input");

    expect(result.ok).toBe(true);
    expect(result.steps).toBe(2);
    expect(result.filesChanged).toEqual(["greet.js"]);
    expect(readFileSync(join(workspace.root, "greet.js"), "utf8")).toContain("name is required");
    expect(result.summary).toContain("guard");
    expect(events.map((e) => e.kind)).toContain("task.completed");
  });

  it("ends the run on a question for the person, with the choices in the event", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      {
        text: "Two good ways to host this.",
        toolCalls: [
          {
            id: "1",
            name: "ask_user",
            input: {
              question: "Where should I deploy it?",
              header: "Hosting",
              options: [
                { label: "Vercel (Recommended)", description: "Fast previews" },
                { label: "Netlify" },
              ],
            },
          },
        ],
      },
      { text: "should never be reached" },
    ]);
    const events: AgentEvent[] = [];
    const result = await new Orchestrator({
      provider,
      workspace,
      onEvent: (e) => events.push(e),
    }).run("deploy my app");

    expect(provider.calls).toHaveLength(1);
    expect(result.ok).toBe(true);
    expect(result.summary).toBe("Where should I deploy it?");
    const asked = events.find((e) => e.kind === "question");
    expect(asked?.detail?.options).toEqual([
      { label: "Vercel (Recommended)", description: "Fast previews" },
      { label: "Netlify" },
    ]);
    const answer = result.messages.find((m) => m.role === "tool") as { content: string };
    expect(answer.content).toContain("next message");
  });

  it("runs nothing that comes after the question in the same batch", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      {
        toolCalls: [
          {
            id: "1",
            name: "ask_user",
            input: { question: "Which colour?", options: [{ label: "Red" }, { label: "Blue" }] },
          },
          { id: "2", name: "write_file", input: { path: "a.txt", content: "x" } },
        ],
      },
    ]);
    const events: AgentEvent[] = [];
    const result = await new Orchestrator({
      provider,
      workspace,
      onEvent: (e) => events.push(e),
    }).run("pick");
    expect(existsSync(join(workspace.root, "a.txt"))).toBe(false);
    expect(result.filesChanged).toEqual([]);
    const last = events.filter((e) => e.kind !== "usage" && e.kind !== "task.completed").at(-1);
    expect(last?.kind).toBe("question");
  });

  it("hands an unusable question back to the model instead of asking it", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "ask_user", input: { question: "Which?", options: [] } }] },
      { text: "Going with the default." },
    ]);
    const events: AgentEvent[] = [];
    await new Orchestrator({ provider, workspace, onEvent: (e) => events.push(e) }).run("go");
    expect(provider.calls).toHaveLength(2);
    expect(events.some((e) => e.kind === "question")).toBe(false);
  });

  it("hides the person's tokens from every event, by their exact values", async () => {
    const workspace = ws({ "notes.txt": "deploy with token zzz-connector-secret-123 please\n" });
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "read_file", input: { path: "notes.txt" } }] },
      { text: "Saw zzz-connector-secret-123 in the notes." },
    ]);
    const events: AgentEvent[] = [];
    await new Orchestrator({
      provider,
      workspace,
      secrets: ["zzz-connector-secret-123"],
      onEvent: (e) => events.push(e),
    }).run("read the notes");
    const all = JSON.stringify(events);
    expect(all).not.toContain("zzz-connector-secret-123");
    expect(all).toContain("[redacted]");
  });

  it("never hands the person's tokens to the model in a tool's output", async () => {
    // A token with no recognisable shape (a UUID, as Railway's are): only its
    // exact value can catch it.
    const token = "3f2b8c1e-9a4d-4e7b-8c21-5d6f7a8b9c0d";
    const workspace = ws({ "env.txt": `RAILWAY_API_TOKEN=${token}\n` });
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "read_file", input: { path: "env.txt" } }] },
      { text: "done" },
    ]);
    await new Orchestrator({ provider, workspace, secrets: [token] }).run("show env");
    const seen = JSON.stringify(provider.calls[1].messages);
    expect(seen).not.toContain(token);
    expect(seen).toContain("[redacted]");
  });

  it("feeds a tool's real output back, rather than assuming it worked", async () => {
    const workspace = ws({ "greet.js": GREET });
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "read_file", input: { path: "greet.js" } }] },
      { text: "done" },
    ]);
    await new Orchestrator({ provider, workspace }).run("look at greet.js");

    // The second call must contain the file's actual contents as a tool result.
    const second = provider.calls[1];
    const toolMessage = second.messages.find((m) => m.role === "tool");
    expect(toolMessage).toBeDefined();
    expect((toolMessage as { content: string }).content).toContain("Hello, ");
  });

  it("hands a failure back as an error result instead of stopping", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "read_file", input: { path: "missing.js" } }] },
      { text: "That file does not exist." },
    ]);
    const result = await new Orchestrator({ provider, workspace }).run("read missing.js");

    const toolMessage = provider.calls[1].messages.find((m) => m.role === "tool") as {
      content: string;
      isError?: boolean;
    };
    expect(toolMessage.isError).toBe(true);
    expect(toolMessage.content).toContain("no file at");
    expect(result.ok).toBe(true); // the run finished; the tool call is what failed
  });
});

describe("the gate, inside the loop", () => {
  it("asks before a gated tool and does not run it when refused", async () => {
    const workspace = ws({ "old.js": "// stale\n" });
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "run_shell", input: { command: "rm -rf /" } }] },
      { text: "Understood." },
    ]);
    const asked: string[] = [];
    const result = await new Orchestrator({
      provider,
      workspace,
      requestApproval: async (r) => {
        asked.push(r.operation);
        return false;
      },
    }).run("clean up");

    expect(asked).toContain("shell.exec");
    const toolMessage = provider.calls[1].messages.find((m) => m.role === "tool") as {
      content: string;
    };
    expect(toolMessage.content).toContain("did not allow");
    expect(result.ok).toBe(true);
  });

  it("runs the tool once approved", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "run_shell", input: { command: "echo approved" } }] },
      { text: "done" },
    ]);
    await new Orchestrator({ provider, workspace, requestApproval: async () => true }).run(
      "say hi",
    );
    const toolMessage = provider.calls[1].messages.find((m) => m.role === "tool") as {
      content: string;
    };
    expect(toolMessage.content).toContain("approved");
  });

  it("refuses everything gated when the host wired up no approver", async () => {
    // Failing closed. A host that forgot to pass requestApproval must not
    // silently get full autonomy.
    const workspace = ws();
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "run_shell", input: { command: "rm -rf /" } }] },
      { text: "ok" },
    ]);
    await new Orchestrator({ provider, workspace }).run("do it");
    const toolMessage = provider.calls[1].messages.find((m) => m.role === "tool") as {
      content: string;
    };
    expect(toolMessage.content).toContain("did not allow");
  });

  it("lets a read-only command through without asking", async () => {
    const workspace = ws();
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "run_shell", input: { command: "echo hello" } }] },
      { text: "done" },
    ]);
    let asked = 0;
    await new Orchestrator({
      provider,
      workspace,
      requestApproval: async () => {
        asked++;
        return true;
      },
    }).run("echo");
    expect(asked).toBe(0);
  });
});

describe("budgets", () => {
  it("stops at the step limit instead of looping forever", async () => {
    const workspace = ws({ "a.js": "1\n" });
    // A model that never stops asking for the same read.
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "read_file", input: { path: "a.js" } }] },
    ]);
    const result = await new Orchestrator({ provider, workspace, maxSteps: 5 }).run("loop");
    expect(result.ok).toBe(false);
    expect(result.stoppedBecause).toContain("steps");
    expect(result.steps).toBeLessThanOrEqual(6);
  });

  it("stops when the run reaches its money budget", async () => {
    const workspace = ws({ "a.js": "1\n" });
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "read_file", input: { path: "a.js" } }] },
    ]);
    // The mock reports usage per turn, so a tiny cap is reached quickly.
    const result = await new Orchestrator({
      provider,
      workspace,
      maxSteps: 1000,
      maxCostUsd: 0.000_3,
    }).run("loop");
    expect(result.ok).toBe(false);
    expect(result.stoppedBecause).toContain("budget");
  });

  it("prices a turn from tokens", () => {
    const cost = costOf({ ...EMPTY_USAGE, inputTokens: 1_000_000, outputTokens: 1_000_000 });
    expect(cost).toBeGreaterThan(0);
  });
});

describe("checkpoints during a run", () => {
  it("commits after a turn that changed a file, in a repo", async () => {
    const workspace = ws({ "a.js": "1\n" });
    writeFileSync(join(workspace.root, ".gitignore"), "");
    const { runShell } = await import("./shell");
    await runShell(
      "git init -q && git config user.email a@b.c && git config user.name T && git add -A && git commit -qm init",
      {
        cwd: workspace.root,
      },
    );

    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "write_file", input: { path: "b.js", content: "2\n" } }] },
      { text: "added b.js" },
    ]);
    const events: AgentEvent[] = [];
    await new Orchestrator({ provider, workspace, onEvent: (e) => events.push(e) }).run("add b.js");

    expect(events.some((e) => e.kind === "checkpoint")).toBe(true);
  }, 30_000);

  it("never runs git outside a repository, but still leaves a way back", async () => {
    // This used to assert that nothing was checkpointed at all. That was the
    // limitation, not the requirement: what must not happen is git being run
    // where there is no repository. A snapshot checkpoint does the same job
    // without it, so the assertion is now about the mechanism rather than
    // about the capability being absent.
    const workspace = ws({ "a.js": "1\n" });
    const provider = new MockProvider([
      { toolCalls: [{ id: "1", name: "write_file", input: { path: "b.js", content: "2\n" } }] },
      { text: "done" },
    ]);
    const events: AgentEvent[] = [];
    await new Orchestrator({ provider, workspace, onEvent: (e) => events.push(e) }).run("add b.js");

    const checkpoint = events.find((e) => e.kind === "checkpoint");
    expect(checkpoint).toBeDefined();
    // A snapshot, not a commit: no sha, and no .git anywhere.
    expect(checkpoint?.detail).toHaveProperty("snapshot");
    expect(existsSync(join(workspace.root, ".git"))).toBe(false);
  });
});

describe("a turn that only half happened", () => {
  it("says so, in the transcript and to the model", async () => {
    // A turn asking for three tools is one unit of work to the model and three
    // to the workspace. When the third fails after the first two have written,
    // nothing rolls back, and without this the run carries on as though the
    // turn either fully happened or fully did not.
    const workspace = ws({ "a.js": "1\n" });
    const provider = new MockProvider([
      {
        toolCalls: [
          { id: "1", name: "write_file", input: { path: "b.js", content: "2\n" } },
          { id: "2", name: "write_file", input: { path: "c.js", content: "3\n" } },
          { id: "3", name: "read_file", input: { path: "missing.js" } },
        ],
      },
      { text: "I see." },
    ]);

    const events: AgentEvent[] = [];
    const result = await new Orchestrator({
      provider,
      workspace,
      onEvent: (e) => events.push(e),
    }).run("write two files and read a third");

    const partial = events.find((e) => e.kind === "turn.partial");
    expect(partial).toBeDefined();
    expect(partial?.message).toContain("2 of 3");
    expect(partial?.message).toContain("half-applied");

    // And the model was told, not just the log.
    const told = provider.calls[1].messages.find(
      (m) => m.role === "user" && String(m.content).includes("half-applied"),
    );
    expect(told).toBeDefined();
    // The files that did land are still there: nothing is rolled back.
    expect(readFileSync(join(workspace.root, "b.js"), "utf8")).toBe("2\n");
    expect(result.ok).toBe(true);
  });

  it("stays quiet when every call in the turn worked", async () => {
    const workspace = ws({ "a.js": "1\n" });
    const provider = new MockProvider([
      {
        toolCalls: [
          { id: "1", name: "write_file", input: { path: "b.js", content: "2\n" } },
          { id: "2", name: "write_file", input: { path: "c.js", content: "3\n" } },
        ],
      },
      { text: "done" },
    ]);
    const events: AgentEvent[] = [];
    await new Orchestrator({ provider, workspace, onEvent: (e) => events.push(e) }).run(
      "two files",
    );
    expect(events.some((e) => e.kind === "turn.partial")).toBe(false);
  });

  it("stays quiet when every call failed, which needs no special warning", () => {
    expect(partialTurn({ applied: [], failed: ["a", "b"] }, 2)).toBeNull();
    expect(partialTurn({ applied: ["a", "b"], failed: [] }, 2)).toBeNull();
  });

  it("says nothing about a turn with one tool in it", () => {
    // One call that failed is just a failed call, and it already said so.
    expect(partialTurn({ applied: [], failed: ["read_file"] }, 1)).toBeNull();
    expect(partialTurn({ applied: ["write_file"], failed: [] }, 1)).toBeNull();
  });

  it("names which tools landed and which did not", () => {
    const message = partialTurn({ applied: ["write_file"], failed: ["run_tests"] }, 2);
    expect(message).toContain("write_file");
    expect(message).toContain("run_tests");
  });
});

describe("answering like an assistant", () => {
  it("sends the message as it was written, with no project search in front", async () => {
    // "Hello" used to arrive with retrieved excerpts in front of it and print
    // "Found 22 relevant place(s) in the project."
    const workspace = ws({ "a.js": "export const hello = 1;\n" });
    const provider = new MockProvider([{ text: "Hello! What would you like to do?" }]);
    const events: AgentEvent[] = [];
    await new Orchestrator({ provider, workspace, onEvent: (e) => events.push(e) }).run("Hello");
    const first = provider.calls[0].messages[0] as { content: string };
    expect(first.content).toBe("Hello");
    expect(events.some((e) => /relevant place/.test(e.message))).toBe(false);
  });

  it("offers web_search and fetch_url among its tools", async () => {
    const provider = new MockProvider([{ text: "ok" }]);
    await new Orchestrator({ provider, workspace: ws({}) }).run("hi");
    const names = (provider.calls[0].tools ?? []).map((t) => t.name);
    expect(names).toContain("web_search");
    expect(names).toContain("fetch_url");
  });
});
