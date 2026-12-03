import { describe, expect, it } from "bun:test";

// Three failures used to vanish into `.catch(() => {})`, each with a real
// cost: a wallet signing with no DevStation review, a prize paid on whatever
// network the wallet happened to be on, an unlink that silently did nothing.
// They are UI code with no harness here, so this keeps the pattern out.

const read = (path: string) => Bun.file(new URL(`../${path}`, import.meta.url)).text();
const SWALLOW = /\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*\{\s*\}\s*\)/;

describe("errors that must be shown, not swallowed", () => {
  it("attaching the external-wallet review", async () => {
    const src = await read("components/web3/Web3Provider.tsx");
    const block = src.slice(src.indexOf("function ExternalWalletReview"));
    expect(block.slice(0, block.indexOf("export function"))).not.toMatch(SWALLOW);
    expect(block).toContain("disconnect({ connector })");
  });

  it("switching network before paying a prize", async () => {
    const src = await read("routes/hackathons.$id.judge.tsx");
    expect(src).not.toMatch(/switchChain\([^)]*\)[^;]*\.catch/);
    expect(src).toContain("nothing was sent");
  });

  it("unlinking a payout wallet", async () => {
    const src = await read("routes/hackathons.account.tsx");
    expect(src).not.toMatch(/authAction\("unlink-wallet"\)\s*\.catch/);
    expect(src).toContain("Could not unlink the wallet");
  });
});
