import { afterEach, describe, expect, it } from "bun:test";
import { registerApprovalDialog } from "@/lib/burner/approval";
import { addReview } from "./external-review";

// The review DevStation puts in front of MetaMask / QIE Wallet transactions.

const ME = "0x1111111111111111111111111111111111111111";

function wallet() {
  const seen: string[] = [];
  const provider = {
    request: async ({ method }: { method: string }) => {
      seen.push(method);
      if (method === "eth_chainId") return "0x7c6";
      if (method === "eth_accounts") return [ME];
      return "0xhash";
    },
  };
  return { provider, seen };
}

let unregister: (() => void) | null = null;
afterEach(() => {
  unregister?.();
  unregister = null;
});

describe("external wallet review", () => {
  it("asks before the wallet sees a transaction, with the network and wallet name", async () => {
    unregister = registerApprovalDialog();
    const { provider, seen } = wallet();
    const asked: unknown[][] = [];
    addReview(provider, "MetaMask", async (...args) => {
      asked.push(args);
      return true;
    });
    await provider.request({
      method: "eth_sendTransaction",
      params: [{ from: ME, to: ME }],
    } as never);
    expect(asked).toHaveLength(1);
    expect(asked[0][2]).toBe(1990);
    expect(asked[0][3]).toBe(ME);
    expect(asked[0][4]).toBe("MetaMask");
    expect(seen).toEqual(["eth_chainId", "eth_sendTransaction"]);
  });

  it("finds the sender when the transaction does not say, and follows the connector's name", async () => {
    unregister = registerApprovalDialog();
    const { provider } = wallet();
    const asked: unknown[][] = [];
    const ask = async (...args: unknown[]) => {
      asked.push(args);
      return true;
    };
    addReview(provider, "Injected", ask as never);
    addReview(provider, "MetaMask", ask as never);
    await provider.request({ method: "eth_sendTransaction", params: [{ to: ME }] } as never);
    expect(asked[0][3]).toBe(ME);
    expect(asked[0][4]).toBe("MetaMask");
  });

  it("a rejected review never reaches the wallet", async () => {
    unregister = registerApprovalDialog();
    const { provider, seen } = wallet();
    addReview(provider, "QIE Wallet", async () => false);
    const err = await provider
      .request({ method: "eth_sendTransaction", params: [{ from: ME }] } as never)
      .catch((e) => e);
    expect(err.code).toBe(4001);
    expect(seen).not.toContain("eth_sendTransaction");
  });

  it("leaves messages and reads to the wallet, and wraps a provider once", async () => {
    unregister = registerApprovalDialog();
    const { provider } = wallet();
    let asks = 0;
    const ask = async () => {
      asks++;
      return true;
    };
    addReview(provider, "MetaMask", ask);
    addReview(provider, "MetaMask", ask);
    await provider.request({ method: "personal_sign", params: ["0x00", ME] } as never);
    await provider.request({ method: "eth_call", params: [] } as never);
    await provider.request({ method: "eth_sendTransaction", params: [{ from: ME }] } as never);
    expect(asks).toBe(1);
  });

  it("with no review screen on the page, the wallet's own confirmation is all there is", async () => {
    const { provider, seen } = wallet();
    addReview(provider, "MetaMask", async () => false);
    await provider.request({ method: "eth_sendTransaction", params: [{ from: ME }] } as never);
    expect(seen).toContain("eth_sendTransaction");
  });

  it("reports a provider it cannot wrap, and never wraps a sealed one twice", async () => {
    const frozen = Object.freeze({ request: async () => null });
    expect(addReview(frozen, "MetaMask", async () => true)).toBe(false);

    unregister = registerApprovalDialog();
    const { provider } = wallet();
    Object.seal(provider);
    let asks = 0;
    const ask = async () => {
      asks++;
      return true;
    };
    expect(addReview(provider, "MetaMask", ask)).toBe(true);
    expect(addReview(provider, "MetaMask", ask)).toBe(true);
    await provider.request({ method: "eth_sendTransaction", params: [{ from: ME }] } as never);
    expect(asks).toBe(1);
  });
});
