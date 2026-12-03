import { describe, expect, it, beforeEach } from "bun:test";
import { cleanName, defaultName, nameFromPrompt, useProjects, type AppProject } from "./projects";

const reset = () => useProjects.setState({ projects: [], activeId: null, hydrated: true });
beforeEach(reset);

const project = (over: Partial<AppProject> = {}): AppProject => ({
  id: "x",
  name: "n",
  createdAt: 0,
  updatedAt: 0,
  files: {},
  history: [],
  turns: [],
  ...over,
});

describe("cleanName", () => {
  it("tidies without discarding what was typed", () => {
    expect(cleanName("  My   Tip Jar  ")).toBe("My Tip Jar");
  });

  it("falls back rather than allowing a nameless project", () => {
    expect(cleanName("   ")).toBe("Untitled app");
    expect(cleanName("", "Keep this")).toBe("Keep this");
  });

  it("bounds a very long name", () => {
    expect(cleanName("x".repeat(500)).length).toBe(60);
  });
});

describe("defaultName", () => {
  it("never collides with an existing name", () => {
    const existing = [project({ name: "Untitled app" }), project({ name: "Untitled app 2" })];
    expect(defaultName(existing)).toBe("Untitled app 3");
  });
});

describe("projects", () => {
  it("creates a project and makes it active", () => {
    const id = useProjects.getState().create("Tip Jar");
    const s = useProjects.getState();
    expect(s.activeId).toBe(id);
    expect(s.active()?.name).toBe("Tip Jar");
  });

  it("keeps files and conversation together", () => {
    // The pairing is the point: reopening restores the code AND what was asked
    // for, so the agent is not left with amnesia about everything but the code.
    useProjects.getState().create("App");
    useProjects.getState().save({
      files: { "app/src/app.js": "const x = 1;" },
      history: [{ role: "user", content: "build a counter" }],
    });
    const a = useProjects.getState().active()!;
    expect(a.files["app/src/app.js"]).toBe("const x = 1;");
    expect(a.history[0].content).toBe("build a counter");
  });

  it("switches between projects without mixing them up", () => {
    const first = useProjects.getState().create("First");
    useProjects.getState().save({ files: { a: "1" } });
    const second = useProjects.getState().create("Second");
    useProjects.getState().save({ files: { b: "2" } });

    useProjects.getState().open(first);
    expect(useProjects.getState().active()?.files).toEqual({ a: "1" });
    useProjects.getState().open(second);
    expect(useProjects.getState().active()?.files).toEqual({ b: "2" });
  });

  it("renames without touching anything else", () => {
    const id = useProjects.getState().create("Old");
    useProjects.getState().save({ files: { a: "1" } });
    useProjects.getState().rename(id, "New");
    const a = useProjects.getState().active()!;
    expect(a.name).toBe("New");
    expect(a.files).toEqual({ a: "1" });
  });

  it("goes home when the open project is deleted", () => {
    // Leaving activeId pointing at a deleted project would open the builder
    // onto nothing.
    const first = useProjects.getState().create("First");
    const second = useProjects.getState().create("Second");
    useProjects.getState().open(second);
    useProjects.getState().remove(second);
    // Home, not another project the person did not ask to open.
    expect(useProjects.getState().activeId).toBeNull();
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual([first]);
  });

  it("ignores a save when nothing is open", () => {
    expect(() => useProjects.getState().save({ files: { a: "1" } })).not.toThrow();
    expect(useProjects.getState().projects).toEqual([]);
  });

  it("starts empty on the server, so hydration matches", () => {
    // A store that read localStorage during render would give the server and
    // the first client render different trees.
    reset();
    expect(useProjects.getState().projects).toEqual([]);
  });
});

describe("persisted data is validated, not trusted", () => {
  // bun's test environment has no localStorage; the store reads it defensively,
  // so a minimal stand-in is enough to exercise the parsing path.
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
  });

  it("drops a corrupt project instead of white-screening the app", () => {
    // localStorage is user-editable and carries data from older versions.
    // An unchecked cast rendered straight into JSX: `t.changed.map(...)` on a
    // non-array throws and takes the whole route down.
    localStorage.setItem(
      "devstation-agent-projects-v1",
      JSON.stringify({
        activeId: "bad",
        projects: [
          { id: "bad", name: "Broken", createdAt: 0, updatedAt: 0, turns: "not-an-array" },
          {
            id: "good",
            name: "Fine",
            createdAt: 0,
            updatedAt: 0,
            files: {},
            history: [],
            turns: [],
          },
        ],
      }),
    );
    useProjects.setState({ projects: [], activeId: null, hydrated: false });
    useProjects.getState().hydrate();
    const s = useProjects.getState();
    // The broken one is repaired (its unreadable conversation dropped), not
    // lost, and nothing renders a non-array as a list.
    expect(s.projects.map((p) => p.id)).toEqual(["bad", "good"]);
    expect(s.projects[0].turns).toEqual([]);
  });

  it("drops a project only when even its id cannot be read", () => {
    localStorage.setItem(
      "devstation-agent-projects-v1",
      JSON.stringify({
        activeId: "x",
        projects: [{ name: "No id" }, { id: "good", name: "Fine", createdAt: 0, updatedAt: 0 }],
      }),
    );
    useProjects.setState({ projects: [], activeId: null, hydrated: false });
    useProjects.getState().hydrate();
    const s = useProjects.getState();
    expect(s.projects.map((p) => p.id)).toEqual(["good"]);
    expect(s.activeId).toBeNull();
  });

  it("survives outright garbage", () => {
    localStorage.setItem("devstation-agent-projects-v1", "{{{not json");
    useProjects.setState({ projects: [], activeId: null, hydrated: false });
    expect(() => useProjects.getState().hydrate()).not.toThrow();
    expect(useProjects.getState().projects).toEqual([]);
  });
});

describe("nameFromPrompt", () => {
  it("names a project after what was asked for", () => {
    expect(nameFromPrompt("Build a tip jar with a QIE amount input")).toBe(
      "Tip jar with a QIE amount input",
    );
    expect(nameFromPrompt("create an NFT gallery")).toBe("NFT gallery");
  });

  it("stops at the first sentence", () => {
    expect(nameFromPrompt("A counter app. Make it colourful and add a reset.")).toBe(
      "A counter app",
    );
  });

  it("bounds a rambling prompt", () => {
    expect(nameFromPrompt("build ".repeat(80)).length).toBeLessThanOrEqual(60);
  });

  it("returns empty for an empty prompt, so the caller can fall back", () => {
    expect(nameFromPrompt("   ")).toBe("");
  });
});

describe("authorship and by-id updates", () => {
  beforeEach(reset);

  const WALLET = "0x531959f78879913f100D9c84C24E3f34a5F4d16f";

  it("records the wallet that created the app", () => {
    // Regression: create()'s interface took `owner` while its implementation
    // did not, so the value was silently discarded. A narrower implementation
    // signature is assignable in TypeScript, so tsc passed and every app would
    // have shipped with owner undefined.
    const id = useProjects.getState().create("Tip Jar", WALLET);
    const p = useProjects.getState().projects.find((x) => x.id === id)!;
    expect(p.owner).toBe(WALLET);
  });

  it("records null rather than undefined when no wallet is given", () => {
    const id = useProjects.getState().create("Anon");
    const p = useProjects.getState().projects.find((x) => x.id === id)!;
    expect(p.owner).toBeNull();
  });

  it("never reassigns authorship on later saves", () => {
    const id = useProjects.getState().create("Mine", WALLET);
    useProjects.getState().save({ files: { "app/index.html": "<h1>hi</h1>" } });
    const p = useProjects.getState().projects.find((x) => x.id === id)!;
    expect(p.owner).toBe(WALLET);
  });

  it("update() patches a project that is not the active one", () => {
    const first = useProjects.getState().create("First", WALLET);
    const second = useProjects.getState().create("Second", WALLET);
    expect(useProjects.getState().activeId).toBe(second);

    useProjects.getState().update(first, { liveUrl: "https://first.devstation.online" });

    const a = useProjects.getState().projects.find((x) => x.id === first)!;
    const b = useProjects.getState().projects.find((x) => x.id === second)!;
    expect(a.liveUrl).toBe("https://first.devstation.online");
    expect(b.liveUrl).toBeUndefined();
    // Viewing another app must not steal the builder's active project.
    expect(useProjects.getState().activeId).toBe(second);
  });

  it("update() ignores an unknown id", () => {
    useProjects.getState().create("Only", WALLET);
    const before = useProjects.getState().projects.length;
    useProjects.getState().update("app-does-not-exist", { name: "Ghost" });
    expect(useProjects.getState().projects).toHaveLength(before);
  });

  it("stores the repo a push landed in", () => {
    const id = useProjects.getState().create("Pushed", WALLET);
    useProjects.getState().update(id, {
      repo: {
        owner: "linoxbt",
        name: "tip-jar",
        url: "https://github.com/linoxbt/tip-jar",
        pushedAt: 1,
      },
    });
    const p = useProjects.getState().projects.find((x) => x.id === id)!;
    expect(p.repo?.url).toBe("https://github.com/linoxbt/tip-jar");
  });
});

describe("a stored project with one bad field", () => {
  it("keeps the project and drops only what is wrong", async () => {
    const { repairProject } = await import("./projects");
    const now = Date.now();
    const repaired = repairProject({
      id: "p1",
      name: "Shop",
      createdAt: now,
      updatedAt: now,
      files: { "index.html": "<h1>Shop</h1>" },
      owner: "x".repeat(400),
      turns: [
        { role: "user", text: "build a shop" },
        {
          role: "assistant",
          text: "Done.",
          steps: [
            {
              tool: "screenshot",
              title: "Took a screenshot",
              shot: `data:image/jpeg;base64,${"A".repeat(200_000)}`,
            },
          ],
        },
        { role: "nobody", text: 1 },
      ],
    });
    expect(repaired?.id).toBe("p1");
    expect(repaired?.files["index.html"]).toBe("<h1>Shop</h1>");
    expect(repaired?.turns).toHaveLength(2);
    expect(repaired?.turns[1].steps?.[0].shot).toBeUndefined();
    expect(repaired?.turns[1].steps?.[0].title).toBe("Took a screenshot");
    expect(repaired?.owner).toBeUndefined();
  });

  it("gives up only when the project itself cannot be read", async () => {
    const { repairProject } = await import("./projects");
    expect(repairProject({ name: "no id" })).toBeNull();
    expect(repairProject(null)).toBeNull();
  });
});

describe("merging another device's copies", () => {
  it("never replaces a project changed here since, nor drops it for an older deletion", () => {
    const base = { createdAt: 1, files: {}, history: [], turns: [] };
    useProjects.setState({
      projects: [
        { ...base, id: "x", name: "Mine, newer", updatedAt: 20 },
        { ...base, id: "y", name: "Older here", updatedAt: 5 },
        { ...base, id: "z", name: "Edited after deletion", updatedAt: 30 },
      ] as AppProject[],
    });
    useProjects
      .getState()
      .mergeRemote(
        [
          { ...base, id: "x", name: "Remote, older", updatedAt: 10 } as AppProject,
          { ...base, id: "y", name: "Remote, newer", updatedAt: 8 } as AppProject,
        ],
        [{ id: "z", upTo: 25 }],
      );
    const byId = Object.fromEntries(useProjects.getState().projects.map((p) => [p.id, p.name]));
    expect(byId).toEqual({ x: "Mine, newer", y: "Remote, newer", z: "Edited after deletion" });
  });
});
