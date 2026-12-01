import { describe, expect, test } from "bun:test";
import {
  checkSnapshot,
  cleanPath,
  importFolder,
  shareId,
  SHARE_ID,
  SHARE_MAX_FILES,
} from "./snapshot";

describe("shared project snapshots", () => {
  test("paths: relative, no traversal", () => {
    expect(cleanPath("contracts/A.sol")).toBe("contracts/A.sol");
    expect(cleanPath("./contracts/A.sol")).toBe("contracts/A.sol");
    expect(cleanPath("/etc/passwd")).toBe("etc/passwd");
    for (const bad of ["../x", "a/../b", "a//b", "a\\b", "", "a/./b"])
      expect(cleanPath(bad)).toBeNull();
  });

  test("refuses empty, non-text, too many and too large", () => {
    expect(checkSnapshot({ files: {} }).ok).toBe(false);
    expect(checkSnapshot({ files: { "a.sol": 5 } }).ok).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: SHARE_MAX_FILES + 1 }, (_, i) => [`f${i}.sol`, "x"]),
    );
    expect(checkSnapshot({ files: many }).ok).toBe(false);
    expect(checkSnapshot({ files: { "a.sol": "x".repeat(400_001) } }).ok).toBe(false);
    expect(checkSnapshot({ files: { "../a.sol": "x" } }).ok).toBe(false);
  });

  test("picks a main file and a name", () => {
    const r = checkSnapshot({ files: { "README.md": "#", "contracts/T.sol": "c" } });
    expect(r.ok && r.snapshot).toMatchObject({ name: "Shared project", main: "contracts/T.sol" });
    const named = checkSnapshot({
      name: " My\u0007 token ",
      main: "README.md",
      files: { "README.md": "#" },
    });
    expect(named.ok && named.snapshot).toMatchObject({ name: "My token", main: "README.md" });
  });

  test("the id is the content's: same files, same link, in any order", async () => {
    const a = checkSnapshot({ name: "x", files: { "a.sol": "1", "b.sol": "2" } });
    const b = checkSnapshot({ name: "x", files: { "b.sol": "2", "a.sol": "1" } });
    const c = checkSnapshot({ name: "x", files: { "a.sol": "1", "b.sol": "3" } });
    if (!a.ok || !b.ok || !c.ok) throw new Error("bad");
    const [ia, ib, ic] = await Promise.all([
      shareId(a.snapshot),
      shareId(b.snapshot),
      shareId(c.snapshot),
    ]);
    expect(ia).toBe(ib);
    expect(ia).not.toBe(ic);
    expect(SHARE_ID.test(ia)).toBe(true);
  });

  test("opens in its own folder", () => {
    expect(importFolder("My Token!", "AbCdEf123456")).toBe("shared/my-token-AbCdEf");
    expect(importFolder("", "AbCdEf123456")).toBe("shared/project-AbCdEf");
  });
});
