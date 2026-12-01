import { describe, expect, test } from "bun:test";
import { numbered, parseLineNotes } from "./explain";

describe("line-by-line notes", () => {
  test("parses single lines and ranges, in order", () => {
    const reply = "L5-7: The constructor runs once.\nL1: The licence.\nL3: Declares the contract.";
    expect(parseLineNotes(reply, 10)).toEqual([
      { from: 1, to: 1, text: "The licence." },
      { from: 3, to: 3, text: "Declares the contract." },
      { from: 5, to: 7, text: "The constructor runs once." },
    ]);
  });

  test("tolerates the shapes models actually produce", () => {
    const reply =
      "- L2 - L4: Range with dashes.\n* L6) Bullet and paren.\nL8. Dot.\nSome chatter\nL9:`code` here";
    expect(parseLineNotes(reply, 20).map((n) => [n.from, n.to, n.text])).toEqual([
      [2, 4, "Range with dashes."],
      [6, 6, "Bullet and paren."],
      [8, 8, "Dot."],
      [9, 9, "code here"],
    ]);
  });

  test("drops lines outside the code, clamps ranges, and waits for unfinished lines", () => {
    expect(parseLineNotes("L0: no\nL99: no\nL4-99: clamped", 10)).toEqual([
      { from: 4, to: 10, text: "clamped" },
    ]);
    expect(parseLineNotes("L1: done\nL2: still stream", 5, false)).toEqual([
      { from: 1, to: 1, text: "done" },
    ]);
  });

  test("numbers code the way the prompt describes", () => {
    expect(numbered("a\nb")).toBe("1| a\n2| b");
  });
});
