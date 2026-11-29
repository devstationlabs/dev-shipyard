import { describe, expect, it } from "bun:test";
import { packTar, splitUstarPath, tarPathFits, unpackTar } from "./tar";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

describe("tar", () => {
  const files = {
    "package.json": '{"name":"x"}\n',
    "src/app.js": "export const x = 1;\n",
    "src/deep/nested/styles.css": "body{color:red}\n",
    "unicode.md": "# héllo: ünicode ✓\n",
  };

  it("produces an archive REAL tar can extract byte-for-byte", () => {
    // docker cp consumes this; if GNU tar cannot read it, docker will not either.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tar-"));
    const archive = path.join(dir, "a.tar");
    fs.writeFileSync(archive, packTar(files));
    execFileSync("tar", ["--no-same-owner", "-xf", archive, "-C", dir]);
    for (const [name, content] of Object.entries(files)) {
      expect(`${name}: ${fs.readFileSync(path.join(dir, name), "utf8")}`).toBe(
        `${name}: ${content}`,
      );
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("passes tar's own listing without checksum complaints", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tar-"));
    const archive = path.join(dir, "a.tar");
    fs.writeFileSync(archive, packTar(files));
    // A bad checksum makes tar warn or fail here.
    const out = execFileSync("tar", ["-tvf", archive]).toString();
    expect(out).toContain("package.json");
    expect(out).toContain("src/deep/nested/styles.css");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("round-trips through its own reader", () => {
    const entries = unpackTar(packTar(files));
    const back = Object.fromEntries(entries.map((e) => [e.path, e.content.toString("utf8")]));
    expect(back).toEqual(files);
  });

  it("keeps the bytes of a file that is not text", () => {
    // An image a project imports. Written as UTF-8 it became something else,
    // and a build that imports ./assets/hero.png had nothing to resolve.
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0xff]);
    const entries = unpackTar(packTar({ "index.html": "<img>", "src/assets/hero.png": png }));
    expect(entries.find((e) => e.path === "src/assets/hero.png")!.content.equals(png)).toBe(true);
    expect(entries.find((e) => e.path === "index.html")!.content.toString()).toBe("<img>");
  });

  it("reads an archive produced by REAL tar", () => {
    // Build output comes back from `docker cp`, i.e. GNU tar's output.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tar-"));
    fs.mkdirSync(path.join(dir, "dist/assets"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dist/index.html"), "<h1>hi</h1>");
    fs.writeFileSync(path.join(dir, "dist/assets/app.js"), "console.log(1)");
    const archive = path.join(dir, "d.tar");
    execFileSync("tar", ["-cf", archive, "-C", dir, "dist"]);
    const entries = unpackTar(fs.readFileSync(archive));
    const paths = entries.map((e) => e.path).sort();
    expect(paths).toContain("dist/index.html");
    expect(paths).toContain("dist/assets/app.js");
    expect(entries.find((e) => e.path === "dist/index.html")!.content.toString()).toBe(
      "<h1>hi</h1>",
    );
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("ignores directory entries rather than treating them as files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tar-"));
    fs.mkdirSync(path.join(dir, "d/sub"), { recursive: true });
    fs.writeFileSync(path.join(dir, "d/sub/a.txt"), "a");
    const archive = path.join(dir, "x.tar");
    execFileSync("tar", ["-cf", archive, "-C", dir, "d"]);
    const entries = unpackTar(fs.readFileSync(archive));
    expect(entries.every((e) => !e.path.endsWith("/"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("long paths", () => {
    // 98 bytes of directories plus a long file name: past the 100-byte name
    // field, so only the ustar prefix can carry it. These used to be cut at 99
    // bytes and arrive in the job as a different path, silently.
    const deep = `src/${"components/".repeat(9)}feature-with-a-long-name/`;
    const long = {
      [`${deep}VeryLongComponentNameThatIsStillReasonable.tsx`]: "export {};\n",
      // A final component of exactly 100 bytes: the field is full, with no NUL.
      [`${"n".repeat(96)}.tsx`]: "full name field\n",
      [`a/${"b".repeat(100)}`]: "name exactly 100 after the prefix\n",
      // Multi-byte characters: the limits are bytes, not characters.
      [`docs/${"é".repeat(60)}/${"ü".repeat(45)}.md`]: "unicode\n",
    };

    it("extracts with REAL tar at the full path", () => {
      for (const p of Object.keys(long)) expect(`${p}: ${tarPathFits(p)}`).toBe(`${p}: true`);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tar-"));
      const archive = path.join(dir, "a.tar");
      fs.writeFileSync(archive, packTar(long));
      execFileSync("tar", ["--no-same-owner", "-xf", archive, "-C", dir]);
      for (const [name, content] of Object.entries(long)) {
        expect(`${name}: ${fs.readFileSync(path.join(dir, name), "utf8")}`).toBe(
          `${name}: ${content}`,
        );
      }
      // And tar lists exactly these, not truncated copies of them.
      const listed = execFileSync("tar", ["--quoting-style=literal", "-tf", archive])
        .toString()
        .trim()
        .split("\n");
      expect(listed.sort()).toEqual(Object.keys(long).sort());
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it("round-trips through its own reader", () => {
      const back = Object.fromEntries(
        unpackTar(packTar(long)).map((e) => [e.path, e.content.toString("utf8")]),
      );
      expect(back).toEqual(long);
    });

    it("reads a long path written by REAL tar", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tar-"));
      const rel = `${deep}FromGnuTar.js`;
      fs.mkdirSync(path.join(dir, deep), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), "1");
      const archive = path.join(dir, "g.tar");
      execFileSync("tar", ["--format=ustar", "-cf", archive, "-C", dir, rel]);
      expect(unpackTar(fs.readFileSync(archive)).map((e) => e.path)).toEqual([rel]);
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it("refuses a path it cannot represent instead of writing another one", () => {
      const nameTooLong = `src/${"x".repeat(101)}`;
      const prefixTooLong = `${"d".repeat(200)}/${"x".repeat(60)}`;
      const noSlash = "y".repeat(101);
      for (const p of [nameTooLong, prefixTooLong, noSlash]) {
        expect(splitUstarPath(p)).toBeNull();
        expect(tarPathFits(p)).toBe(false);
        expect(() => packTar({ [p]: "x" })).toThrow("too long");
      }
    });

    it("splits on the last slash that fits, leaving the name as short as it can", () => {
      const p = `${"a/".repeat(60)}file.txt`;
      const split = splitUstarPath(p)!;
      expect(`${split.prefix}/${split.name}`).toBe(p);
      expect(Buffer.byteLength(split.prefix)).toBeLessThanOrEqual(155);
      expect(split.name).toBe("file.txt");
      expect(splitUstarPath("short/path.js")).toEqual({ name: "short/path.js", prefix: "" });
    });
  });
});
