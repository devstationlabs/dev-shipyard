import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SOURCE_REPO } from "@/lib/source-repo";

// Bun has no ?raw loader; read the template the same way and fill it in.
const template = readFileSync(join(import.meta.dir, "install.sh"), "utf8");

describe("install.sh", () => {
  it("has one placeholder, for the repository", () => {
    expect(template.split("__SOURCE_REPO__").length).toBe(2);
    expect(template).toContain('REPO="${DEVSTATION_REPO:-__SOURCE_REPO__}"');
  });

  it("names the same repository as every other link", () => {
    const filled = template.replace("__SOURCE_REPO__", SOURCE_REPO);
    expect(filled).toContain(`REPO="\${DEVSTATION_REPO:-${SOURCE_REPO}}"`);
    expect(filled).not.toContain("__SOURCE_REPO__");
  });

  it("downloads from that repository's releases and checks SHA256SUMS", () => {
    expect(template).toContain("https://github.com/$REPO/releases/latest/download/$target");
    expect(template).toContain("SHA256SUMS");
  });
});
