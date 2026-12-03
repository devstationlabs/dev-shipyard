import { describe, expect, it } from "bun:test";
import { WELCOMED_COOKIE, hasWelcomed, skipsTutorials } from "@/lib/entry";

const welcomed = `a=1; ${WELCOMED_COOKIE}=1; b=2`;

describe("the console's front door", () => {
  it("sends a returning browser that opens the console's address to the Overview", () => {
    expect(skipsTutorials("/", welcomed)).toBe(true);
  });

  it("shows a first visit the tutorials", () => {
    expect(skipsTutorials("/", "a=1")).toBe(false);
  });

  it("always opens the tutorials when /learn is asked for by name", () => {
    expect(skipsTutorials("/learn", welcomed)).toBe(false);
    expect(skipsTutorials("/learn/", welcomed)).toBe(false);
  });

  it("reads only its own cookie, exactly", () => {
    expect(hasWelcomed(`x${WELCOMED_COOKIE}=1`)).toBe(false);
    expect(hasWelcomed(`${WELCOMED_COOKIE}=0`)).toBe(false);
    expect(hasWelcomed(welcomed)).toBe(true);
  });
});
