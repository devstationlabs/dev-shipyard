import { describe, expect, test } from "bun:test";
import { parseCommandLine } from "./command-line";

describe("terminal command line", () => {
  test("words and quoted arguments", () => {
    expect(parseCommandLine(`deploy MyToken "My Token" MTK 1000`)).toEqual({
      name: "deploy",
      args: ["MyToken", "My Token", "MTK", "1000"],
    });
    expect(parseCommandLine(`test T 'a b' "say \\"hi\\""`)).toEqual({
      name: "test",
      args: ["T", "a b", 'say "hi"'],
    });
  });
  test("an optional devstation prefix, any case", () => {
    expect(parseCommandLine("devstation verify 0xabc")).toEqual({
      name: "verify",
      args: ["0xabc"],
    });
    expect(parseCommandLine("  Help  ")).toEqual({ name: "help", args: [] });
    expect(parseCommandLine("")).toEqual({ name: "", args: [] });
  });
});
