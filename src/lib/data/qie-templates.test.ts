import { describe, expect, it } from "bun:test";
import type { Abi } from "viem";
import { runSuite } from "@/lib/testing/runner";
import { testSuite } from "@/lib/testing/types";
import { QIE_TEMPLATES } from "./qie-templates";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const solc = require("solc");

// The QIE-only templates (Phase 7), run in an EVM against stand-ins for QIE's
// own contracts: QIE ID's record stores and reverse lookups, QUSDC, and the
// QIEDEX router. The stand-ins behave like the real ones where it matters:
// an unknown name resolves to nothing, an expired one reverts, the router
// refuses a swap that would pay out less than the minimum.

function compile(name: string, source: string) {
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { [`${name}.sol`]: { content: source } },
        settings: {
          evmVersion: "shanghai",
          outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
        },
      }),
    ),
  );
  const errors = (out.errors ?? [])
    .filter((e: { severity: string }) => e.severity === "error")
    .map((e: { formattedMessage: string }) => e.formattedMessage) as string[];
  return { out, errors };
}

const compileHelper = async (source: string) => {
  const { out, errors } = compile("Helper", source);
  const contracts: Record<string, { abi: unknown[]; bytecode: `0x${string}` }> = {};
  for (const file of Object.values(out.contracts ?? {}) as Record<string, never>[]) {
    for (const [n, c] of Object.entries(file)) {
      const art = c as { abi: unknown[]; evm: { bytecode: { object: string } } };
      contracts[n] = { abi: art.abi, bytecode: `0x${art.evm.bytecode.object}` };
    }
  }
  return { contracts, errors };
};

const MOCKS = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
function eq(string memory a, string memory b) pure returns (bool) { return keccak256(bytes(a)) == keccak256(bytes(b)); }
contract Store {
  string private n; address private qieRec; string private evmRec;
  constructor(string memory n_, address qieRec_, string memory evmRec_) { n = n_; qieRec = qieRec_; evmRec = evmRec_; }
  function resolveCurrency(string calldata d, string calldata c) external view returns (address) {
    if (eq(d, "expired.qie")) revert("Metadata:domain expired");
    return eq(d, n) && eq(c, "qie") ? qieRec : address(0);
  }
  function resolveMetadata(string calldata d, string calldata k) external view returns (string memory) {
    if (eq(d, "expired.qie")) revert("Metadata:domain expired");
    return eq(d, n) && eq(k, "evm") ? evmRec : "";
  }
}
contract Reverse {
  address private a1; string private n1; address private a2; string private n2;
  constructor(address a1_, string memory n1_, address a2_, string memory n2_) { a1 = a1_; n1 = n1_; a2 = a2_; n2 = n2_; }
  function _of(address a) private view returns (string memory) { return a == a1 ? n1 : a == a2 ? n2 : ""; }
  function resolve(address a) external view returns (string memory) { return _of(a); }
  function userDomain(address a) external view returns (string memory) { return _of(a); }
}
contract Token {
  mapping(address => uint256) public balanceOf; uint256 private fee;
  constructor(address to, uint256 amount, uint256 fee_) { balanceOf[to] = amount; fee = fee_; }
  function mint(address to, uint256 a) external { balanceOf[to] += a; }
  function transferFrom(address f, address t, uint256 a) external returns (bool) {
    require(balanceOf[f] >= a, "bal"); balanceOf[f] -= a; balanceOf[t] += a - fee; return true; }
}
contract Router {
  address public WETH; Token private out; uint256 private rate;
  constructor(address weth_, address out_, uint256 rate_) { WETH = weth_; out = Token(out_); rate = rate_; }
  function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory a) {
    require(path.length == 2 && path[0] == WETH && path[1] == address(out), "PATH");
    a = new uint256[](2); a[0] = amountIn; a[1] = amountIn * rate / 1e18;
  }
  function swapExactETHForTokens(uint256 minOut, address[] calldata path, address to, uint256 deadline)
    external payable returns (uint256[] memory a) {
    require(deadline >= block.timestamp, "EXPIRED");
    require(path.length == 2 && path[0] == WETH && path[1] == address(out), "PATH");
    uint256 o = msg.value * rate / 1e18;
    require(o >= minOut, "INSUFFICIENT_OUTPUT_AMOUNT");
    out.mint(to, o);
    a = new uint256[](2); a[0] = msg.value; a[1] = o;
  }
}`;

const helper = (as: string, contract: string, args: unknown[]) => ({
  as,
  solidity: MOCKS,
  contract,
  args,
});

const BOB = "0x00000000000000000000000000000000000000bB";
const NOBODY = "0x0000000000000000000000000000000000000099";
const ZERO = "0x0000000000000000000000000000000000000000";

function artifact(id: string) {
  const t = QIE_TEMPLATES.find((x) => x.id === id)!;
  const { out, errors } = compile(t.name, t.solidity);
  const art = out.contracts?.[`${t.name}.sol`]?.[t.name];
  return { t, errors, abi: art?.abi as Abi, bytecode: `0x${art?.evm.bytecode.object}` as const };
}

async function run(id: string, suite: unknown) {
  const { abi, bytecode } = artifact(id);
  const result = await runSuite({ abi, bytecode, suite: testSuite.parse(suite), compileHelper });
  expect(result.deployError).toBeUndefined();
  for (const o of result.outcomes) {
    expect({ name: o.name, passed: o.passed, detail: o.detail }).toEqual({
      name: o.name,
      passed: true,
      detail: undefined,
    });
  }
  return result;
}

describe("QIE templates", () => {
  it("each compiles, and its published ABI is the compiler's", () => {
    for (const t of QIE_TEMPLATES) {
      const a = artifact(t.id);
      expect(a.errors, t.id).toEqual([]);
      expect(JSON.parse(t.abi), t.id).toEqual(a.abi);
      expect(t.mainnetOnly, t.id).toBeTruthy();
    }
  });

  it("QieNamePay pays the address a name points to, and refuses unknown or expired names", async () => {
    await run("qie-name-pay", {
      deploy: [
        helper("$WSTORE", "Store", ["alice.qie", "$OTHER", ""]),
        // Paid store, EVM record only: the documented fallback.
        helper("$PSTORE", "Store", ["bob.qie", ZERO, BOB]),
        helper("$TOKEN", "Token", ["$OWNER", "1000000000", "0"]),
      ],
      deployArgs: ["$WSTORE", "$PSTORE"],
      tests: [
        {
          name: "free-ID store",
          call: "resolve",
          args: ["alice.qie"],
          expect: { equals: "$OTHER" },
        },
        {
          name: "paid store, evm record",
          call: "resolve",
          args: ["bob.qie"],
          expect: { equals: BOB },
        },
        { name: "unknown", call: "resolve", args: ["nobody.qie"], expect: { equals: ZERO } },
        { name: "expired", call: "resolve", args: ["expired.qie"], expect: { equals: ZERO } },
        {
          name: "pay QIE",
          call: "pay",
          args: ["alice.qie", "thanks"],
          value: "1000",
          expect: { emits: "PaidName" },
        },
        {
          name: "unknown name refused",
          call: "pay",
          args: ["nobody.qie", ""],
          value: "1000",
          expect: { reverts: "NAME_NOT_FOUND" },
        },
        { name: "no value", call: "pay", args: ["alice.qie", ""], expect: { reverts: "NO_VALUE" } },
        {
          name: "pay a token",
          call: "payToken",
          args: ["$TOKEN", "bob.qie", "500000", "invoice 7"],
          expect: { emits: "PaidName" },
        },
        {
          name: "not a token",
          call: "payToken",
          args: [NOBODY, "bob.qie", "1", ""],
          expect: { reverts: "NOT_A_TOKEN" },
        },
      ],
    });
  }, 120_000);

  it("QieNameLookup returns a name only when it points back to the address", async () => {
    await run("qie-name-lookup", {
      deploy: [
        // $OTHER's "default" is someone else's name: a spoof that must not show.
        helper("$DEFAULT", "Reverse", ["$OWNER", "alice.qie", "$OTHER", "alice.qie"]),
        helper("$REGISTRY", "Reverse", ["$OTHER", "other.qie", NOBODY, "ghost.qie"]),
        helper("$WSTORE", "Store", ["alice.qie", "$OWNER", ""]),
        helper("$PSTORE", "Store", ["other.qie", "$OTHER", ""]),
      ],
      deployArgs: ["$DEFAULT", "$REGISTRY", "$WSTORE", "$PSTORE"],
      tests: [
        { name: "default name", call: "nameOf", args: ["$OWNER"], expect: { equals: "alice.qie" } },
        {
          name: "spoofed default skipped, free name used",
          call: "nameOf",
          args: ["$OTHER"],
          expect: { equals: "other.qie" },
        },
        { name: "name pointing elsewhere", call: "nameOf", args: [NOBODY], expect: { equals: "" } },
        { name: "forward", call: "addressOf", args: ["other.qie"], expect: { equals: "$OTHER" } },
        {
          name: "isNameOf true",
          call: "isNameOf",
          args: ["$OWNER", "alice.qie"],
          expect: { equals: true },
        },
        {
          name: "isNameOf false",
          call: "isNameOf",
          args: ["$OTHER", "alice.qie"],
          expect: { equals: false },
        },
      ],
    });
  }, 120_000);

  it("QusdcPayments records each order once and pays the payee directly", async () => {
    await run("qusdc-payments", {
      deploy: [helper("$TOKEN", "Token", ["$OWNER", "1000000000", "0"])],
      deployArgs: ["$TOKEN", "$OTHER", "$OWNER"],
      tests: [
        { name: "pay", call: "pay", args: ["order-1", "1000000"], expect: { emits: "Paid" } },
        { name: "recorded", call: "isPaid", args: ["order-1"], expect: { equals: true } },
        { name: "unpaid", call: "isPaid", args: ["order-2"], expect: { equals: false } },
        {
          name: "once only",
          call: "pay",
          args: ["order-1", "1"],
          expect: { reverts: "ALREADY_PAID" },
        },
        { name: "empty id", call: "pay", args: ["", "1"], expect: { reverts: "BAD_ORDER_ID" } },
        { name: "zero", call: "pay", args: ["order-3", "0"], expect: { reverts: "NO_AMOUNT" } },
        {
          name: "only the owner moves the payee",
          call: "setPayee",
          args: ["$OTHER"],
          from: "$OTHER",
          expect: { reverts: "NOT_OWNER" },
        },
        {
          name: "owner can",
          call: "setPayee",
          args: ["$OWNER"],
          expect: { emits: "PayeeChanged" },
        },
      ],
    });
  }, 120_000);

  it("QusdcPayments refuses a token that takes a fee on transfer", async () => {
    await run("qusdc-payments", {
      deploy: [helper("$FEE", "Token", ["$OWNER", "1000000000", "10"])],
      deployArgs: ["$FEE", "$OTHER", "$OWNER"],
      tests: [
        {
          name: "fee token",
          call: "pay",
          args: ["o", "1000"],
          expect: { reverts: "FEE_ON_TRANSFER" },
        },
      ],
    });
  }, 120_000);

  it("QieToQusdcPayments swaps on the router, enforces the minimum, and pays once", async () => {
    await run("qie-to-qusdc-payments", {
      deploy: [
        helper("$WQIE", "Token", ["$OWNER", "0", "0"]),
        helper("$QUSDC", "Token", ["$OWNER", "0", "0"]),
        // 1 QIE -> 0.167 QUSDC (6 decimals), close to the live pool.
        helper("$ROUTER", "Router", ["$WQIE", "$QUSDC", "167000"]),
      ],
      deployArgs: ["$ROUTER", "$QUSDC", "$OTHER", "$OWNER"],
      tests: [
        { name: "wqie from router", call: "wqie", expect: { equals: "$WQIE" } },
        {
          name: "quote",
          call: "quote",
          args: ["1000000000000000000"],
          expect: { equals: "167000" },
        },
        {
          name: "pay",
          call: "pay",
          args: ["order-1", "160000"],
          value: "1000000000000000000",
          expect: { emits: "Paid" },
        },
        { name: "recorded", call: "isPaid", args: ["order-1"], expect: { equals: true } },
        {
          name: "once only",
          call: "pay",
          args: ["order-1", "1"],
          value: "1000",
          expect: { reverts: "ALREADY_PAID" },
        },
        {
          name: "below the minimum reverts",
          call: "pay",
          args: ["order-2", "200000"],
          value: "1000000000000000000",
          expect: { reverts: "INSUFFICIENT_OUTPUT_AMOUNT" },
        },
        {
          name: "a minimum is required",
          call: "pay",
          args: ["order-3", "0"],
          value: "1000",
          expect: { reverts: "SET_MIN_OUT" },
        },
        { name: "no value", call: "pay", args: ["order-4", "1"], expect: { reverts: "NO_VALUE" } },
      ],
    });
  }, 120_000);
});
