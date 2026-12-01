import { describe, expect, test } from "bun:test";
import { getTemplate } from "@/lib/data/templates";
import { parseTemplateArgs } from "@/lib/template-args";
import { STARTERS, starterArgs } from "./starters";

const OWNER = "0x00000000000000000000000000000000000000aa";

describe("start-screen starters", () => {
  test("each one is a real template whose prefilled form passes the deploy form's checks", () => {
    for (const s of STARTERS) {
      const t = getTemplate(s.templateId);
      expect(t, s.id).toBeDefined();
      // The deploy page adds the connected wallet as owner; nothing else is
      // left for the person to fill in.
      const owner = Object.fromEntries(
        t!.args.filter((a) => a.type === "address").map((a) => [a.name, OWNER]),
      );
      const result = parseTemplateArgs(t!.args, { ...s.args, ...owner });
      expect(result.ok, `${s.id}: ${result.ok ? "" : JSON.stringify(result.errors)}`).toBe(true);
    }
  });

  test("arguments only for the template a starter belongs to", () => {
    expect(starterArgs("token", "simple-erc20")).toMatchObject({ symbol_: "MFT" });
    expect(starterArgs("token", "simple-erc721")).toBeNull();
    expect(starterArgs(undefined, "simple-erc20")).toBeNull();
  });
});
