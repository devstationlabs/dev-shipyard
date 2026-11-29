import { describe, expect, test } from "bun:test";
import { previewRequestProblem } from "./bridge-policy";
import { agentStartMessage } from "@/lib/agent-access/request-auth";

const hex = (text: string) =>
  `0x${Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("")}`;
const ADDR = "0x1111111111111111111111111111111111111111";

describe("a preview cannot harvest DevStation's own signatures", () => {
  const signIn = agentStartMessage({
    address: ADDR,
    issuedAt: Date.now(),
    domain: "console.devstation.online",
    nonce: "abcdef0123456789",
  });
  test("the sign-in message, as text", () => {
    expect(previewRequestProblem("personal_sign", [signIn, ADDR])).not.toBeNull();
  });
  test("the sign-in message, hex-encoded", () => {
    expect(previewRequestProblem("personal_sign", [hex(signIn), ADDR])).not.toBeNull();
  });
  test("the gas top-up message", () => {
    expect(
      previewRequestProblem("personal_sign", [hex("DevStation gas top-up request\n..."), ADDR]),
    ).not.toBeNull();
  });
  test("a token permit", () => {
    const typed = JSON.stringify({ primaryType: "Permit", domain: {}, types: {}, message: {} });
    expect(previewRequestProblem("eth_signTypedData_v4", [ADDR, typed])).not.toBeNull();
  });
  test("an ordinary app signature is still allowed through to the user", () => {
    expect(
      previewRequestProblem("personal_sign", [hex("Vote yes on proposal 4"), ADDR]),
    ).toBeNull();
    expect(previewRequestProblem("eth_sendTransaction", [{ to: ADDR }])).toBeNull();
  });
});
