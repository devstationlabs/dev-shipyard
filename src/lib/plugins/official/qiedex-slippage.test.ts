import { describe, expect, it } from "bun:test";
import { SLIPPAGE_JS } from "./qiedex-slippage";

type Check = { value: number | null; error: string | null; warning: string | null };
const js = new Function(`${SLIPPAGE_JS}; return { slippageOf, minOutWith };`)() as {
  slippageOf: (raw: unknown) => Check;
  minOutWith: (outWei: string, slip: number) => string;
};

describe("QIEDEX slippage", () => {
  it("accepts 0.1% to 50%", () => {
    expect(js.slippageOf("0.1")).toEqual({ value: 0.1, error: null, warning: null });
    expect(js.slippageOf("1").value).toBe(1);
    expect(js.slippageOf(" 2,5 ").value).toBe(2.5);
    expect(js.slippageOf(".5").value).toBe(0.5);
    expect(js.slippageOf("50").value).toBe(50);
  });

  it("refuses 0, empty and out-of-range values instead of turning them into 1%", () => {
    for (const raw of ["0", "", "  ", "0.05", "50.01", "100", "-1", "abc", "1e2", null]) {
      const c = js.slippageOf(raw);
      expect(c.value).toBeNull();
      expect(c.error).toBeTruthy();
    }
  });

  it("warns above 5%", () => {
    expect(js.slippageOf("5").warning).toBeNull();
    expect(js.slippageOf("5.5").warning).toContain("High slippage");
    expect(js.slippageOf("50").warning).toContain("50%");
  });

  it("computes the minimum received", () => {
    expect(js.minOutWith("1000000", 1)).toBe("990000");
    expect(js.minOutWith("1000000", 0.1)).toBe("999000");
    expect(js.minOutWith("1000000", 50)).toBe("500000");
  });
});
