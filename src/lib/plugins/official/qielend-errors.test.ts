import { describe, expect, it } from "bun:test";
import { encodeAbiParameters, maxUint256, toEventSelector } from "viem";
import { FAILURE_TOPIC, LEND_ERRORS_JS } from "./qielend-errors";
import { qielendPlugin } from "./qielend";

type Log = { address: string; topics: string[]; data: string };
// The same source the panel runs.
const lend = new Function(
  `${LEND_ERRORS_JS}; return { lendResultProblem, lendFailureInLogs, lendErrorText, aprOf, apyOf, MAX_UINT };`,
)() as {
  lendResultProblem: (result: unknown, action: string) => string | null;
  lendFailureInLogs: (logs: Log[], addresses: string[], fromComptroller?: boolean) => string | null;
  lendErrorText: (code: number, detail: number, fromComptroller: boolean) => string;
  aprOf: (perBlock: string, blocksPerYear: string) => string;
  apyOf: (perBlock: string, blocksPerYear: string) => number;
  MAX_UINT: string;
};

const MARKET = "0x3EcD3b3fa22Cc251301BA78F4Ba014f78B6FE542";
const failure = (address: string, error: bigint, info: bigint, detail: bigint): Log => ({
  address,
  topics: [FAILURE_TOPIC],
  data: encodeAbiParameters(
    [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
    [error, info, detail],
  ),
});

describe("QIELend: accepted or refused", () => {
  it("the Failure topic and max uint are right", () => {
    expect(FAILURE_TOPIC).toBe(toEventSelector("Failure(uint256,uint256,uint256)"));
    expect(lend.MAX_UINT).toBe(maxUint256.toString());
  });

  it("a zero return is accepted, anything else is refused with a reason", () => {
    expect(lend.lendResultProblem("0", "supply")).toBeNull();
    expect(lend.lendResultProblem("13", "supply")).toContain("your balance is too low");
    expect(lend.lendResultProblem("14", "withdraw")).toContain("enough cash");
    // 3 = the comptroller refused; the simulation cannot say why, so the hint is per action.
    expect(lend.lendResultProblem("3", "borrow")).toContain("not enough collateral");
    expect(lend.lendResultProblem("3", "withdraw")).toContain("under-collateralised");
    expect(lend.lendResultProblem("99", "borrow")).toContain("error code 99");
  });

  it("enterMarkets must return 0 for every market", () => {
    expect(lend.lendResultProblem(["0"], "collateral")).toBeNull();
    expect(lend.lendResultProblem(["0", "9"], "collateral")).toContain("not listed");
    expect(lend.lendResultProblem([], "collateral")).toContain("nothing");
    expect(lend.lendResultProblem("0x", "supply")).toContain("instead of an error code");
  });

  it("reads the comptroller's reason from a market's Failure log", () => {
    // borrow refused: COMPTROLLER_REJECTION (3), detail INSUFFICIENT_LIQUIDITY (4)
    const logs = [
      { address: "0x0000000000000000000000000000000000000001", topics: ["0x01"], data: "0x" },
      failure(MARKET.toLowerCase(), 3n, 14n, 4n),
    ];
    const why = lend.lendFailureInLogs(logs, [MARKET]);
    expect(why).toContain("not enough collateral");
    expect(why).toContain("code 3, detail 4");
  });

  it("ignores Failure logs from other contracts, and receipts without one", () => {
    expect(
      lend.lendFailureInLogs(
        [failure("0x0000000000000000000000000000000000000002", 3n, 0n, 4n)],
        [MARKET],
      ),
    ).toBeNull();
    expect(lend.lendFailureInLogs([], [MARKET])).toBeNull();
    expect(lend.lendFailureInLogs(undefined as unknown as Log[], [MARKET])).toBeNull();
  });

  it("comptroller Failure logs use the comptroller's codes", () => {
    expect(lend.lendFailureInLogs([failure(MARKET, 16n, 0n, 0n)], [MARKET], true)).toContain(
      "too many markets",
    );
  });
});

describe("QIELend rates", () => {
  it("uses the interest rate model's blocksPerYear (8,520,000 on chain)", () => {
    // 1e18 * 5% / 8,520,000 per block is 5.00% a year with the model's figure.
    const perBlock = ((5n * 10n ** 16n + 8_519_999n) / 8_520_000n).toString();
    expect(lend.aprOf(perBlock, "8520000")).toBe("5.00%");
    expect(lend.aprOf(perBlock, "8760000")).toBe("5.14%");
    expect(lend.apyOf(perBlock, "8520000")).toBeCloseTo(Math.pow(1 + 0.05 / 365, 365) - 1, 4);
  });

  it("the panel no longer hard-codes 8,760,000 blocks a year", () => {
    const html =
      qielendPlugin.panel && "html" in qielendPlugin.panel ? qielendPlugin.panel.html : "";
    expect(html).not.toContain("8760000");
    expect(html).toContain('"blocksPerYear"');
    expect(qielendPlugin.ai?.context).not.toContain("8,760,000");
    expect(qielendPlugin.snippets?.[0].code).toContain("blocksPerYear()");
  });

  it("every QIELend write in the panel is checked first", () => {
    const html =
      qielendPlugin.panel && "html" in qielendPlugin.panel ? qielendPlugin.panel.html : "";
    for (const fn of ["mint", "redeemUnderlying", "borrow", "repayBorrow", "enterMarkets"]) {
      const calls = [
        ...html.matchAll(new RegExp(`"${fn}", \\[[^\\n]*?\\], undefined, "([a-z]+)"\\)`, "g")),
      ];
      expect(calls.length).toBeGreaterThan(0);
    }
    expect(html).toContain("DevStation.simulate(");
    expect(html).toContain("lendFailureInLogs(r.logs");
  });
});
