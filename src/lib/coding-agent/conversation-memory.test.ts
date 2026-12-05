import { describe, expect, it } from "bun:test";
import type { ProviderMessage } from "../agent/providers/types";
import {
  MAX_MEMORY_ENTRIES,
  cleanMemory,
  condenseHistory,
  memoryFromTurns,
  messagesFromMemory,
} from "./conversation-memory";

/** A turn with a large tool result, like reading or writing a big file. */
function turn(i: number, bulk = 20_000): ProviderMessage[] {
  return [
    { role: "user", content: `Request ${i}` },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: `t${i}`, name: "write_file", input: { path: `src/f${i}.ts` } }],
    },
    { role: "tool", toolCallId: `t${i}`, content: "x".repeat(bulk) },
    { role: "assistant", content: `Answer ${i}` },
  ];
}

describe("condenseHistory", () => {
  it("returns a short conversation unchanged", () => {
    const ms = turn(1, 10);
    expect(condenseHistory(ms, 10_000)).toEqual(ms);
  });

  it("keeps every request of a very long project, recent ones whole", () => {
    const ms = Array.from({ length: 400 }, (_, i) => turn(i)).flat();
    const kept = condenseHistory(ms, 300_000);
    const size = kept.reduce(
      (n, m) =>
        n + m.content.length + ("toolCalls" in m ? JSON.stringify(m.toolCalls ?? []).length : 0),
      0,
    );
    expect(size).toBeLessThanOrEqual(300_000);
    expect(kept[0].role).toBe("user");
    const text = kept.map((m) => m.content).join("\n");
    // The first requests (what the project is) and the latest are both there.
    expect(text).toMatch(/Request 0\b/);
    expect(text).toContain("Answer 0");
    expect(text).toContain("Request 399");
    // The newest exchange is whole, tool result included.
    expect(kept.at(-1)?.content).toBe("Answer 399");
    expect(kept.at(-2)?.role).toBe("tool");
  });

  it("stays within the limit when condensed again turn after turn", () => {
    let ms: ProviderMessage[] = [];
    for (let i = 0; i < 300; i++) {
      ms = condenseHistory([...ms, ...turn(i)], 150_000);
    }
    const text = ms.map((m) => m.content).join("\n");
    expect(text.length).toBeLessThanOrEqual(150_000);
    expect(text.match(/\[Earlier in this project, condensed\]/g)).toHaveLength(1);
    expect(text).toMatch(/Request 0\b/);
    expect(text).toContain("Request 299");
  });

  it("never starts on a tool result", () => {
    const ms: ProviderMessage[] = [
      { role: "tool", toolCallId: "x", content: "left over" },
      ...turn(1, 10),
    ];
    expect(condenseHistory(ms, 10_000)[0].role).toBe("user");
  });
});

describe("memory for a new machine", () => {
  it("turns a project's chat into a conversation the model can read", () => {
    const memory = memoryFromTurns([
      { role: "user", text: "Build a staking app", images: ["data:"] },
      {
        role: "assistant",
        text: "Built it.",
        changed: ["contracts/Staking.sol"],
        steps: [{ title: "Wrote the contract", target: "contracts/Staking.sol" }],
      },
      { role: "user", text: "Now deploy it" },
    ]);
    const ms = messagesFromMemory(memory);
    expect(ms.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(ms[0].content).toContain("Build a staking app");
    expect(ms[0].content).toContain("1 picture(s)");
    expect(ms[1].content).toContain("contracts/Staking.sol");
    expect(ms[3].content).toContain("No reply was saved");
  });

  it("refuses malformed entries and keeps the newest within limits", () => {
    const raw = [
      { role: "system", text: "no" },
      { role: "user", text: 5 },
      ...Array.from({ length: MAX_MEMORY_ENTRIES + 10 }, (_, i) => ({
        role: "user",
        text: `m${i}`,
      })),
    ];
    const clean = cleanMemory(raw);
    expect(clean).toHaveLength(MAX_MEMORY_ENTRIES);
    expect(clean.at(-1)?.text).toBe(`m${MAX_MEMORY_ENTRIES + 9}`);
    expect(cleanMemory("nope")).toEqual([]);
  });
});
