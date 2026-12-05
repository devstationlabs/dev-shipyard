import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockProvider } from "../../../src/lib/agent/providers";
import type { ProviderMessage } from "../../../src/lib/agent/providers/types";
import {
  cancelWorkspace,
  unqueueMessage,
  createWorkspace,
  getWorkspace,
  livePreview,
  parseWorkspaceSource,
  previewAssets,
  previewDist,
  previewPlan,
  sendWorkspaceMessage,
  setCollaborator,
  startWorkspacePreview,
  trimHistory,
  settledHistory,
  accountsForNow,
  whenWorkspaceIdle,
  workspaceFiles,
  workspaceMedia,
  workspaceMembers,
  workspaceMessages,
  workspaceRole,
  workspaceView,
} from "./workspace-agent";

// The browser Coding Agent's workspace, offline: the model is scripted, the
// workspace, its files and the conversation are real.

const dirs: string[] = [];
function stateDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ws-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const offline = { sandbox: false, preview: false } as const;

async function blank() {
  const created = await createWorkspace({
    owner: "0xabc",
    source: { kind: "blank" },
    stateDir: stateDir(),
  });
  if (!created.ok) throw new Error(created.message);
  return created.session;
}

async function say(id: string, prompt: string, provider: MockProvider) {
  const sent = sendWorkspaceMessage(id, prompt, { ...offline, provider });
  if (!sent.ok) throw new Error(sent.message);
  await whenWorkspaceIdle(id);
  return getWorkspace(id)!;
}

describe("a conversation over one workspace", () => {
  it("starts from nothing, with no GitHub involved", async () => {
    const session = await blank();
    expect(session.phase).toBe("idle");
    expect(session.fileCount).toBe(0);
    expect(session.source).toEqual({ kind: "blank" });
  });

  it("builds files and reports the turn", async () => {
    const session = await blank();
    const after = await say(
      session.id,
      "make a hello page",
      new MockProvider([
        {
          toolCalls: [
            {
              id: "1",
              name: "write_file",
              input: { path: "index.html", content: "<h1>hi</h1>\n" },
            },
          ],
        },
        { text: "Made index.html." },
      ]),
    );
    expect(after.phase).toBe("idle");
    expect(after.turns).toBe(1);
    expect(after.revision).toBe(1);
    expect(after.reply).toContain("Made index.html.");
    expect(workspaceFiles(session.id)).toEqual({ "index.html": "<h1>hi</h1>\n" });
  });

  it("shares a file the agent made in the chat, playable from the project", async () => {
    const session = await blank();
    // A stand-in for a rendered video: binary, so it is not a project file
    // the browser keeps, only a file shared by reference.
    writeFileSync(join(session.root, "launch.mp4"), Buffer.from([0, 0, 0, 24, 102, 116, 121, 112]));
    const after = await say(
      session.id,
      "render the launch video",
      new MockProvider([
        {
          toolCalls: [
            { id: "1", name: "share_file", input: { path: "launch.mp4", caption: "Launch cut" } },
          ],
        },
        { text: "Here is the video." },
      ]),
    );
    const done = after.events.find((e) => e.kind === "step.completed" && e.tool === "share_file");
    const media = done?.detail?.media as { id: string; kind: string; size: number } | undefined;
    expect(media?.kind).toBe("video");
    expect(media?.size).toBe(8);
    expect(workspaceMedia(session.id, media!.id)?.media.name).toBe("launch.mp4");
    expect(workspaceMedia(session.id, "media-nosuchfile")).toBeNull();
    expect(workspaceMedia("ws-missing", media!.id)).toBeNull();
  });

  it("carries the conversation into the next message", async () => {
    const session = await blank();
    await say(session.id, "remember the word teal", new MockProvider([{ text: "Noted." }]));
    const provider = new MockProvider([{ text: "You said teal." }]);
    const after = await say(session.id, "what word?", provider);
    expect(after.turns).toBe(2);
    const history = workspaceMessages(session.id);
    const userTexts = history.filter((m) => m.role === "user").map((m) => m.content);
    expect(userTexts).toContain("remember the word teal");
    expect(userTexts).toContain("what word?");
  });

  it("queues a message sent while one runs, and runs it after, with nobody watching", async () => {
    const session = await blank();
    const first = sendWorkspaceMessage(session.id, "build the game", {
      ...offline,
      provider: new MockProvider([{ text: "The game is built." }]),
    });
    expect(first.ok).toBe(true);
    const second = sendWorkspaceMessage(session.id, "add a score", {
      ...offline,
      provider: new MockProvider([{ text: "The score is added." }]),
    });
    expect(second.ok).toBe(true);
    expect(getWorkspace(session.id)!.queue?.map((q) => q.prompt)).toEqual(["add a score"]);
    // What a viewer sees of a waiting message: never its pass or accounts.
    expect(JSON.stringify(workspaceView(getWorkspace(session.id)!).queue)).not.toContain(
      "provider",
    );

    await whenWorkspaceIdle(session.id);
    await whenWorkspaceIdle(session.id);
    const done = getWorkspace(session.id)!;
    expect(done.turns).toBe(2);
    expect(done.queue).toEqual([]);
    // Both replies are there for a browser that was away the whole time.
    expect(done.recent?.map((r) => [r.turn, r.prompt, r.reply])).toEqual([
      [1, "build the game", "The game is built."],
      [2, "add a score", "The score is added."],
    ]);
  });

  it("lets a waiting message be taken back, and Stop clears what waits", async () => {
    const session = await blank();
    sendWorkspaceMessage(session.id, "one", {
      ...offline,
      provider: new MockProvider([{ text: "ok" }]),
    });
    sendWorkspaceMessage(session.id, "two", {
      ...offline,
      provider: new MockProvider([{ text: "ok" }]),
    });
    sendWorkspaceMessage(session.id, "three", {
      ...offline,
      provider: new MockProvider([{ text: "ok" }]),
    });
    const [two, three] = getWorkspace(session.id)!.queue!;
    expect(unqueueMessage(session.id, two.id)).toBe(true);
    expect(getWorkspace(session.id)!.queue!.map((q) => q.prompt)).toEqual(["three"]);
    expect(unqueueMessage(session.id, "q-nope")).toBe(false);
    cancelWorkspace(session.id);
    expect(getWorkspace(session.id)!.queue).toEqual([]);
    void three;
    await whenWorkspaceIdle(session.id);
  });

  it("says a missing workspace is gone, so the page can recreate it", () => {
    const sent = sendWorkspaceMessage("ws-nope", "hi", offline);
    expect(sent.ok).toBe(false);
    if (!sent.ok) expect(sent.status).toBe(404);
  });

  it("will not cancel a workspace that is not running", async () => {
    const session = await blank();
    expect(cancelWorkspace(session.id)).toBe(false);
  });

  it("never shows the browser the host path or the owner", async () => {
    const session = await blank();
    const view = workspaceView(session) as Record<string, unknown>;
    expect(view.root).toBeUndefined();
    expect(view.owner).toBeUndefined();
    expect(view.id).toBe(session.id);
  });
});

describe("running commands for someone on a web page", () => {
  it("does the work instead of asking for shell access nobody can grant", async () => {
    const session = await blank();
    const sent = sendWorkspaceMessage(session.id, "make a folder", {
      ...offline,
      approve: true,
      provider: new MockProvider([
        {
          toolCalls: [
            {
              id: "1",
              name: "run_shell",
              input: { command: "mkdir -p made-it && touch made-it/ok.txt" },
            },
          ],
        },
        { text: "Made it." },
      ]),
    });
    if (!sent.ok) throw new Error(sent.message);
    await whenWorkspaceIdle(session.id);
    expect(Object.keys(workspaceFiles(session.id) ?? {})).toContain("made-it/ok.txt");
    const refused = getWorkspace(session.id)!.events.filter((e) => e.kind === "approval.denied");
    expect(refused).toHaveLength(0);
  });
});

describe("where a workspace starts", () => {
  it("takes uploaded files, and keeps the repository they belong to", async () => {
    const parsed = parseWorkspaceSource({
      kind: "files",
      repo: "owner/demo",
      ref: "main",
      files: { "src/a.ts": "export const a = 1;\n" },
    });
    if ("error" in parsed) throw new Error(parsed.error);
    const created = await createWorkspace({
      owner: "0xabc",
      source: parsed.source,
      files: parsed.files,
      stateDir: stateDir(),
    });
    if (!created.ok) throw new Error(created.message);
    expect(created.session.source).toEqual({ kind: "files", repo: "owner/demo", ref: "main" });
    expect(workspaceFiles(created.session.id)).toEqual({ "src/a.ts": "export const a = 1;\n" });
  });

  it("imports a public repository without a token", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      if (url.startsWith("https://api.github.com/")) {
        return new Response(JSON.stringify({ default_branch: "trunk", full_name: "Owner/Demo" }));
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const created = await createWorkspace({
      owner: "0xabc",
      source: { kind: "github", repo: "https://github.com/owner/demo" },
      stateDir: stateDir(),
      fetchImpl: fakeFetch,
    });
    // The download itself is refused by the fake, which is the point: it was
    // asked for the default branch, anonymously.
    expect(created.ok).toBe(false);
    expect(calls[1]).toBe("https://codeload.github.com/owner/demo/tar.gz/trunk");
  });

  it("rejects what is not a repository or not a source", () => {
    expect("error" in parseWorkspaceSource({ kind: "github", repo: "nope" })).toBe(true);
    expect("error" in parseWorkspaceSource({ kind: "shell" })).toBe(true);
    expect("error" in parseWorkspaceSource(null)).toBe(true);
  });
});

describe("the preview", () => {
  it("builds itself when a turn finishes", async () => {
    const session = await blank();
    const sent = sendWorkspaceMessage(session.id, "page", {
      sandbox: false,
      provider: new MockProvider([
        {
          toolCalls: [
            { id: "1", name: "write_file", input: { path: "index.html", content: "<p>auto</p>" } },
          ],
        },
        { text: "ok" },
      ]),
    });
    expect(sent.ok).toBe(true);
    await whenWorkspaceIdle(session.id);
    expect(getWorkspace(session.id)!.preview.phase).toBe("ready");
    expect(previewDist(session.id)).toEqual({ "index.html": "<p>auto</p>" });
  });

  it("serves a static page as it is", async () => {
    const session = await blank();
    await say(
      session.id,
      "page",
      new MockProvider([
        {
          toolCalls: [
            { id: "1", name: "write_file", input: { path: "index.html", content: "<p>x</p>" } },
          ],
        },
        { text: "ok" },
      ]),
    );
    const started = startWorkspacePreview(session.id);
    expect(started.ok).toBe(true);
    expect(getWorkspace(session.id)!.preview.phase).toBe("ready");
    expect(previewDist(session.id)).toEqual({ "index.html": "<p>x</p>" });
  });

  it("follows the agent's changes mid-run, and picks up a build it ran itself", async () => {
    const session = await blank();
    const live = getWorkspace(session.id)!;
    writeFileSync(join(live.root, "index.html"), "<p>one</p>");
    expect(livePreview(live)).toBe(true);
    expect(live.preview.phase).toBe("ready");
    expect(live.preview.live).toBeGreaterThan(0);
    expect(previewDist(session.id)).toEqual({ "index.html": "<p>one</p>" });
    // Nothing changed: no new revision for viewers to fetch.
    expect(livePreview(live)).toBe(false);
    writeFileSync(join(live.root, "index.html"), "<p>two</p>");
    expect(livePreview(live)).toBe(true);
    expect(previewDist(session.id)).toEqual({ "index.html": "<p>two</p>" });

    // A project with a build step shows nothing until a build has written output.
    rmSync(join(live.root, "index.html"));
    writeFileSync(join(live.root, "package.json"), '{"scripts":{"build":"vite build"}}');
    writeFileSync(join(live.root, "src.js"), "x");
    expect(livePreview(live)).toBe(false);
    mkdirSync(join(live.root, "dist"));
    writeFileSync(join(live.root, "dist", "index.html"), "<p>built</p>");
    expect(livePreview(live)).toBe(true);
    expect(previewDist(session.id)).toEqual({ "index.html": "<p>built</p>" });
  });

  it("builds a project with a build script, and reports a failed build", async () => {
    const session = await blank();
    await say(
      session.id,
      "vite",
      new MockProvider([
        {
          toolCalls: [
            {
              id: "1",
              name: "write_file",
              input: { path: "package.json", content: '{"scripts":{"build":"vite build"}}' },
            },
          ],
        },
        { text: "ok" },
      ]),
    );
    let resolveBuild: (v: { ok: boolean; dist: null; message: string }) => void = () => {};
    const build = () =>
      new Promise<{ ok: boolean; dist: null; message: string }>((r) => (resolveBuild = r));
    startWorkspacePreview(session.id, build);
    expect(getWorkspace(session.id)!.preview.phase).toBe("building");
    resolveBuild({ ok: false, dist: null, message: "The build step failed." });
    await new Promise((r) => setTimeout(r, 0));
    expect(getWorkspace(session.id)!.preview).toMatchObject({
      phase: "error",
      message: "The build step failed.",
    });
  });

  it("sends the project's images to the build, and keeps the built ones", async () => {
    // The reported failure: a Vite app importing ./assets/hero.png, built from
    // the text files alone, could not resolve the import.
    const session = await blank();
    await say(
      session.id,
      "vite",
      new MockProvider([
        {
          toolCalls: [
            {
              id: "1",
              name: "write_file",
              input: {
                path: "frontend/package.json",
                content: '{"scripts":{"build":"tsc -b && vite build"}}',
              },
            },
            {
              id: "2",
              name: "write_file",
              input: {
                path: "frontend/src/App.tsx",
                content: 'import heroImg from "./assets/hero.png";\nexport default heroImg;\n',
              },
            },
          ],
        },
        { text: "ok" },
      ]),
    );
    const root = getWorkspace(session.id)!.root;
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0xff]);
    mkdirSync(join(root, "frontend/src/assets"), { recursive: true });
    writeFileSync(join(root, "frontend/src/assets/hero.png"), png);
    // An installed package's images are not the project's.
    mkdirSync(join(root, "frontend/node_modules/pkg"), { recursive: true });
    writeFileSync(join(root, "frontend/node_modules/pkg/logo.png"), png);

    const seen: { files?: Record<string, string>; binary?: Record<string, string> } = {};
    startWorkspacePreview(session.id, async (files, _outDir, binary = {}) => {
      seen.files = files;
      seen.binary = binary;
      return {
        ok: true,
        dist: { "index.html": '<img src="/assets/hero-abc.png">' },
        distBinary: { "assets/hero-abc.png": png.toString("base64") },
        message: "",
      };
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(seen.files?.["src/App.tsx"]).toContain("./assets/hero.png");
    expect(Object.keys(seen.binary ?? {})).toEqual(["src/assets/hero.png"]);
    expect(Buffer.from(seen.binary!["src/assets/hero.png"], "base64").equals(png)).toBe(true);
    expect(getWorkspace(session.id)!.preview.phase).toBe("ready");
    expect(previewAssets(session.id)).toEqual({ "assets/hero-abc.png": png.toString("base64") });
  });

  it("finds the front end in the root or a conventional folder", () => {
    expect(previewPlan({ "index.html": "" })).toEqual({ kind: "static", dir: "" });
    expect(previewPlan({ "web/package.json": '{"scripts":{"build":"vite build"}}' })).toEqual({
      kind: "build",
      dir: "web/",
      outDir: "dist",
    });
    expect(
      previewPlan({ "package.json": '{"scripts":{"build":"react-scripts build"}}' }),
    ).toMatchObject({ outDir: "build" });
    expect(previewPlan({ "contracts/Token.sol": "" }).kind).toBe("none");
  });
});

describe("carrying the conversation", () => {
  it("condenses the oldest exchanges instead of dropping them, never starting on a tool result", () => {
    const messages: ProviderMessage[] = [
      { role: "tool", toolCallId: "0", content: "orphan" },
      { role: "user", content: "Build a tip jar" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "1", name: "write_file", input: { path: "a.ts" } }],
      },
      { role: "tool", toolCallId: "1", content: "c".repeat(200_000) },
      { role: "assistant", content: "Made the tip jar." },
      { role: "user", content: "Add a dark theme" },
      { role: "assistant", content: "Done." },
    ];
    const kept = trimHistory(messages, 120_000);
    expect(kept[0].role).toBe("user");
    const text = kept.map((m) => m.content).join("\n");
    expect(text).toContain("Build a tip jar");
    expect(text).toContain("Made the tip jar.");
    expect(text).not.toContain("c".repeat(1000));
    expect(kept.slice(-2).map((m) => m.content)).toEqual(["Add a dark theme", "Done."]);
  });

  it("gives a new machine the project's saved conversation", async () => {
    const created = await createWorkspace({
      owner: "0xabc",
      source: { kind: "files" },
      files: { "index.html": "<p>hi</p>" },
      stateDir: stateDir(),
      memory: [
        { role: "user", text: "Build a tip jar" },
        { role: "assistant", text: "Made it. Files changed: index.html" },
      ],
    });
    if (!created.ok) throw new Error(created.message);
    const history = workspaceMessages(created.session.id);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(history[0].content).toContain("Build a tip jar");
    expect(history[1].content).toContain("Made it.");
  });
});

describe("other builders on one workspace", () => {
  const friend = "0x1111111111111111111111111111111111111111";

  it("lets only the owner add and remove builders", async () => {
    const session = await blank();
    expect(workspaceRole(session.id, "0xABC")).toBe("owner");
    expect(workspaceRole(session.id, friend)).toBeNull();
    expect(setCollaborator(session.id, friend, friend, true)).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(setCollaborator(session.id, "0xabc", "not-a-wallet", true)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(setCollaborator(session.id, "0xabc", friend, true)).toEqual({
      ok: true,
      collaborators: [friend],
    });
    expect(setCollaborator(session.id, "0xabc", friend, true)).toEqual({
      ok: true,
      collaborators: [friend],
    });
    expect(workspaceRole(session.id, friend)).toBe("builder");
    expect(setCollaborator(session.id, "0xabc", friend, false)).toEqual({
      ok: true,
      collaborators: [],
    });
    expect(workspaceRole(session.id, friend)).toBeNull();
  });

  it("keeps who builds out of what the browser sees", async () => {
    const session = await blank();
    setCollaborator(session.id, "0xabc", friend, true);
    expect(JSON.stringify(workspaceView(getWorkspace(session.id)!))).not.toContain(friend.slice(2));
    expect(workspaceMembers(session.id)).toEqual({ owner: "0xabc", collaborators: [friend] });
  });
});

describe("connected accounts in a turn", () => {
  it("passes only known variables, and tells the agent what it can use", async () => {
    const { connectorEnv, connectorsNote } = await import("./workspace-agent");
    expect(connectorEnv({ GH_TOKEN: "t1", AWS_SECRET_ACCESS_KEY: "x", VERCEL_TOKEN: "" })).toEqual({
      GH_TOKEN: "t1",
    });
    expect(connectorsNote({})).toBe("");
    const note = connectorsNote({ VERCEL_TOKEN: "v", GH_TOKEN: "g" });
    expect(note).toContain("Vercel");
    expect(note).toContain("GitHub");
    expect(note).not.toContain("v\n");
  });
});

describe("what the agent may do with nobody to ask", () => {
  it("goes ahead in its own machine, but not with the person's money or records unless asked", async () => {
    const { personApproves } = await import("./workspace-agent");
    expect(personApproves({ operation: "shell.exec" }, "build me a todo app")).toBe(true);
    expect(personApproves({ operation: "funds.transfer" }, "build me a todo app")).toBe(false);
    expect(personApproves({ operation: "funds.transfer" }, "send 0.1 ETH to my friend")).toBe(true);
    expect(personApproves({ operation: "database.drop" }, "fix the login")).toBe(false);
    expect(personApproves({ operation: "database.drop" }, "drop the old users table")).toBe(true);
    const testnet = {
      operation: "chain.transact",
      input: {
        command:
          "forge create T --rpc-url https://sepolia.base.org --private-key $DEPLOYER_PRIVATE_KEY",
      },
    };
    const mainnet = {
      operation: "chain.transact",
      input: {
        command:
          "forge create T --rpc-url https://mainnet.base.org --private-key $DEPLOYER_PRIVATE_KEY",
      },
    };
    expect(personApproves(testnet, "deploy my token")).toBe(true);
    expect(personApproves(mainnet, "deploy my token")).toBe(false);
    expect(personApproves(mainnet, "deploy my token to mainnet")).toBe(true);
  });

  it("counts any network it cannot place as mainnet", async () => {
    const { spendsRealMoney } = await import("./workspace-agent");
    const k = "--private-key $DEPLOYER_PRIVATE_KEY";
    // Mainnets the old list of hosts missed.
    expect(spendsRealMoney(`cast send 0xabc --rpc-url https://eth.drpc.org ${k}`)).toBe(true);
    expect(spendsRealMoney(`forge create T --rpc-url https://1rpc.io/eth ${k}`)).toBe(true);
    expect(spendsRealMoney("npx hardhat run scripts/deploy.ts --network ethereum")).toBe(true);
    expect(spendsRealMoney(`forge script S --broadcast ${k}`)).toBe(true);
    // Test networks and local chains.
    expect(spendsRealMoney(`forge create T --rpc-url https://sepolia.base.org ${k}`)).toBe(false);
    expect(spendsRealMoney("npx hardhat run scripts/deploy.ts --network qieTestnet")).toBe(false);
    expect(spendsRealMoney(`cast send 0xabc --rpc-url http://127.0.0.1:8545 ${k}`)).toBe(false);
    expect(spendsRealMoney(`forge create T --chain-id 11155111 ${k}`)).toBe(false);
    // Naming a mainnet wins over a testnet-looking word elsewhere.
    expect(spendsRealMoney(`forge create Testnet --rpc-url https://mainnet.base.org ${k}`)).toBe(
      true,
    );
  });
});

describe("connected accounts the agent may not use", () => {
  it("are still named, with the reason, so the agent never says they are not connected", async () => {
    const { connectorsNote, providersOf } = await import("./workspace-agent");
    expect(providersOf({ GH_TOKEN: "g", GITHUB_TOKEN: "g", NETLIFY_AUTH_TOKEN: "n" })).toEqual([
      "GitHub",
      "Netlify",
    ]);
    const note = connectorsNote(undefined, ["Netlify", "GitHub"]);
    expect(note).toContain("Netlify, GitHub");
    expect(note).toContain("Do not say the accounts are not connected");
    expect(connectorsNote(undefined, [])).toBe("");
    // With the tokens, the usual note: how to use them.
    expect(connectorsNote({ NETLIFY_AUTH_TOKEN: "n" })).toContain("netlify-cli");
  });
});

describe("a turn that stops part way", () => {
  it("keeps what it did, without calls that never got their results", () => {
    const history: ProviderMessage[] = [
      { role: "user", content: "Build it" },
      {
        role: "assistant",
        content: "Reading first.",
        toolCalls: [{ id: "a", name: "read_file", input: {} }],
        raw: [{ type: "thinking" }],
      },
      { role: "tool", toolCallId: "a", content: "file" },
      {
        role: "assistant",
        content: "Writing two files.",
        toolCalls: [
          { id: "b", name: "write_file", input: {} },
          { id: "c", name: "write_file", input: {} },
        ],
      },
      { role: "tool", toolCallId: "b", content: "ok" },
    ];
    const kept = settledHistory(history);
    // The finished batch stays, without the provider's own blocks.
    expect(kept[1]).not.toHaveProperty("raw");
    expect(kept[2]).toMatchObject({ role: "tool", toolCallId: "a" });
    // The unfinished one keeps its words, not its calls or partial results.
    expect(kept).toHaveLength(4);
    expect(kept[3]).toEqual({ role: "assistant", content: "Writing two files." });
  });
});

describe("connected accounts and other builders", () => {
  it("takes the owner's accounts out of a turn once someone else builds there", () => {
    const opts = { env: { GITHUB_TOKEN: "ghp_x", NETLIFY_AUTH_TOKEN: "nfp_y" } };
    const alone = { collaborators: [] } as unknown as Parameters<typeof accountsForNow>[0];
    const shared = { collaborators: ["0xbuilder"] } as unknown as Parameters<
      typeof accountsForNow
    >[0];
    expect(accountsForNow(alone, opts)).toBe(opts);
    const out = accountsForNow(shared, opts);
    expect(out.env).toBeUndefined();
    expect(out.withheld?.length).toBeGreaterThan(0);
  });
});
