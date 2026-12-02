import { describe, expect, it } from "bun:test";
import {
  HttpRequestError,
  InsufficientFundsError,
  RpcRequestError,
  TimeoutError,
  TransactionExecutionError,
  keccak256,
  type Hex,
} from "viem";
import { alreadyKnown, broadcast, nodeRefused } from "./broadcast";

const TX = "0x02f86c0182" as Hex;
const HASH = keccak256(TX);

const rpcError = (message: string, code = -32000) =>
  new RpcRequestError({ body: {}, url: "https://rpc.example/", error: { code, message } });
const timeout = () => new TimeoutError({ body: {}, url: "https://rpc.example/" });
const http = () =>
  new HttpRequestError({ url: "https://rpc.example/", details: "socket hang up", body: {} });

describe("sponsor broadcast", () => {
  it("is sent when the node takes it", async () => {
    const r = await broadcast({
      sign: async () => TX,
      sendRaw: async () => HASH,
      seen: async () => false,
    });
    expect(r).toEqual({ status: "sent", hash: HASH });
  });

  it("is not sent when signing fails", async () => {
    let sent = false;
    const r = await broadcast({
      sign: async () => {
        throw new Error("nonce lookup failed");
      },
      sendRaw: async () => {
        sent = true;
      },
      seen: async () => false,
    });
    expect(r.status).toBe("not_sent");
    expect(sent).toBe(false);
  });

  it("is not sent when the node refuses it", async () => {
    const refused = new TransactionExecutionError(
      new InsufficientFundsError({ cause: rpcError("insufficient funds for gas * price + value") }),
      { account: undefined, chain: undefined } as never,
    );
    const r = await broadcast({
      sign: async () => TX,
      sendRaw: async () => {
        throw refused;
      },
      seen: async () => false,
    });
    expect(r.status).toBe("not_sent");
  });

  it("is unknown, with its hash, when the connection drops or times out", async () => {
    for (const err of [timeout(), http(), new Error("fetch failed")]) {
      const r = await broadcast({
        sign: async () => TX,
        sendRaw: async () => {
          throw err;
        },
        seen: async () => false,
      });
      expect(r).toMatchObject({ status: "unknown", hash: HASH });
    }
  });

  it("is sent when the node already has it, or knows its hash", async () => {
    const known = await broadcast({
      sign: async () => TX,
      sendRaw: async () => {
        throw rpcError("already known");
      },
      seen: async () => false,
    });
    expect(known.status).toBe("sent");
    const seen = await broadcast({
      sign: async () => TX,
      sendRaw: async () => {
        throw timeout();
      },
      seen: async (h) => h === HASH,
    });
    expect(seen).toEqual({ status: "sent", hash: HASH });
  });

  it("classifies errors", () => {
    expect(nodeRefused(rpcError("nonce too low"))).toBe(true);
    expect(nodeRefused(timeout())).toBe(false);
    expect(nodeRefused(http())).toBe(false);
    expect(nodeRefused(new Error("boom"))).toBe(false);
    expect(alreadyKnown(rpcError("Known transaction: abc"))).toBe(true);
    expect(alreadyKnown(rpcError("nonce too low"))).toBe(false);
  });
});
