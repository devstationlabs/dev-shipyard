import { describe, expect, it } from "bun:test";
import { withDeadline } from "./deadline";

describe("withDeadline", () => {
  it("returns the result when it arrives in time", async () => {
    expect(await withDeadline(Promise.resolve(5), 50, null)).toBe(5);
  });
  it("returns the fallback when it does not", async () => {
    expect(await withDeadline(new Promise(() => {}), 10, "late")).toBe("late");
  });
  it("passes on a failure that comes in time", async () => {
    await expect(withDeadline(Promise.reject(new Error("x")), 50, null)).rejects.toThrow("x");
  });
});
