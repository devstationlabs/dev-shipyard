import { afterEach, describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BuildsVisibility, EARLY_PUBLIC_WARNING } from "./Builds";

// Organisers are warned that builds made public before the deadline are seen
// by teams still building.

const html = (stillOpen: boolean, isPublic = false) =>
  renderToStaticMarkup(
    <BuildsVisibility
      isPublic={isPublic}
      busy={false}
      onChange={() => {}}
      whoSees="organisers, judges and each team"
      stillOpen={stillOpen}
    />,
  );

describe("BuildsVisibility", () => {
  it("warns while submissions are open, private or public", () => {
    expect(html(true)).toContain(EARLY_PUBLIC_WARNING.slice(0, 40));
    expect(html(true, true)).toContain(EARLY_PUBLIC_WARNING.slice(0, 40));
  });

  it("says nothing more after the deadline", () => {
    expect(html(false)).not.toContain(EARLY_PUBLIC_WARNING.slice(0, 40));
  });
});

describe("switching builds public before the deadline", () => {
  const realConfirm = globalThis.confirm;
  afterEach(() => {
    globalThis.confirm = realConfirm;
  });

  // The switch's handler, found in the rendered element tree.
  type El = { type: unknown; props: { onClick?: () => void; children?: unknown; role?: string } };
  const switchOf = (stillOpen: boolean, onChange: (on: boolean) => void) => {
    const tree = BuildsVisibility({
      isPublic: false,
      busy: false,
      onChange,
      whoSees: "x",
      stillOpen,
    }) as unknown as El;
    const find = (node: unknown): El | null => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const n of node) {
          const hit = find(n);
          if (hit) return hit;
        }
        return null;
      }
      const el = node as El;
      if (el.props?.role === "switch") return el;
      return find(el.props?.children);
    };
    return find(tree)!;
  };

  it("asks first, and stays private when the organiser says no", () => {
    const calls: boolean[] = [];
    let asked = "";
    globalThis.confirm = (msg?: string) => {
      asked = String(msg);
      return false;
    };
    switchOf(true, (on) => calls.push(on)).props.onClick!();
    expect(asked).toContain("Make the builds public now?");
    expect(calls).toEqual([]);
    globalThis.confirm = () => true;
    switchOf(true, (on) => calls.push(on)).props.onClick!();
    expect(calls).toEqual([true]);
  });

  it("does not ask after the deadline", () => {
    const calls: boolean[] = [];
    globalThis.confirm = () => {
      throw new Error("asked");
    };
    switchOf(false, (on) => calls.push(on)).props.onClick!();
    expect(calls).toEqual([true]);
  });
});
