import { describe, expect, it } from "bun:test";
import { wrapFocus } from "./useDialog";

// Tab inside a dialog: the browser moves focus between its controls, and the
// dialog only steps in at either end, to wrap instead of leaving.

describe("focus inside a dialog", () => {
  it("wraps from the last control to the first, and back", () => {
    expect(wrapFocus(2, 3, false)).toBe(0);
    expect(wrapFocus(0, 3, true)).toBe(2);
  });

  it("leaves the middle to the browser", () => {
    expect(wrapFocus(1, 3, false)).toBeNull();
    expect(wrapFocus(1, 3, true)).toBeNull();
  });

  it("enters at the near end when focus is on the dialog itself", () => {
    expect(wrapFocus(-1, 3, false)).toBe(0);
    expect(wrapFocus(-1, 3, true)).toBe(2);
  });

  it("has nowhere to go in a dialog with no controls", () => {
    expect(wrapFocus(-1, 0, false)).toBeNull();
  });

  it("stays put on a single control", () => {
    expect(wrapFocus(0, 1, false)).toBe(0);
    expect(wrapFocus(0, 1, true)).toBe(0);
  });
});
