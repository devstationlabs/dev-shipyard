import { describe, expect, it } from "bun:test";
import { selectorNames } from "./selector-names";

const answer = (names: string[], sel = "0xd09de08a") =>
  (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        result: { function: { [sel]: names.map((name) => ({ name })) } },
      }),
    )) as unknown as typeof fetch;

describe("selectorNames", () => {
  it("returns a signature whose hash is the selector", async () => {
    expect(await selectorNames("0xd09de08a", answer(["increment()"]))).toEqual(["increment()"]);
  });

  it("drops a name that does not hash to the selector", async () => {
    // 0x06661abd is count(); the list claims something else for it.
    expect(
      await selectorNames("0x06661ABD", answer(["drainWallet(address)"], "0x06661abd")),
    ).toEqual([]);
  });

  it("is empty when offline or given junk", async () => {
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await selectorNames("0x12345678", down)).toEqual([]);
    expect(await selectorNames("increment", answer(["increment()"]))).toEqual([]);
  });
});
