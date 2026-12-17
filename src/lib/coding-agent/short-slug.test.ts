import { describe, expect, it } from "bun:test";
import { shortSlug } from "./short-slug";

describe("shortSlug", () => {
  it("keeps the words that name the app", () => {
    expect(
      shortSlug("Build me a simple guestbook dApp on QIE mainnet and publish it on DevStation"),
    ).toBe("guestbook");
    expect(shortSlug("Write a staking contract with rewards")).toBe("staking-rewards");
    expect(shortSlug("Create a todo list app")).toBe("todo-list");
  });

  it("stays short", () => {
    const s = shortSlug("Make a decentralized marketplace for handmade jewellery collectibles");
    expect(s.length).toBeLessThanOrEqual(20);
    expect(s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("falls back to a usable name", () => {
    expect(shortSlug("Build a dApp")).toBe("my-app");
    expect(shortSlug("")).toBe("my-app");
  });
});
