import { describe, expect, it } from "bun:test";
import {
  compileErrors,
  deployableContracts,
  shortVersion,
  standardInputFor,
  type RemixCompilation,
} from "./compilation";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const solc = require("solc");

// What Remix would hand the plugin, made by real solc with settings Remix users
// pick (optimizer on, a non-default EVM version), and two files with an import.
const SOURCES = {
  "contracts/IGreeter.sol": {
    content: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
interface IGreeter { function greet() external view returns (string memory); }
`,
  },
  "contracts/Greeter.sol": {
    content: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import "./IGreeter.sol";
abstract contract Base { uint256 public created = block.number; }
contract Greeter is IGreeter, Base {
    string private message;
    constructor(string memory m) { message = m; }
    function greet() external view returns (string memory) { return message; }
}
`,
  },
};
const SETTINGS = {
  optimizer: { enabled: true, runs: 1000 },
  evmVersion: "paris",
  outputSelection: { "*": { "*": ["abi", "evm.bytecode", "metadata"] } },
};

function compile(sources: object, settings: object) {
  return JSON.parse(solc.compile(JSON.stringify({ language: "Solidity", sources, settings })));
}

const remixResult = (): RemixCompilation => ({
  data: compile(SOURCES, SETTINGS),
  source: { sources: SOURCES, target: "contracts/Greeter.sol" },
});

describe("the QIE plugin's reading of Remix's compilation", () => {
  it("lists only contracts with bytecode, the compile target first", () => {
    const list = deployableContracts(remixResult());
    expect(list.map((c) => c.id)).toEqual(["contracts/Greeter.sol:Greeter"]);
    expect(list[0].bytecode.startsWith("0x")).toBe(true);
    expect(shortVersion(list[0].metadata)).toMatch(/^0\.8\.\d+$/);
  });

  it("rebuilds the exact input: recompiling it gives the same bytecode", () => {
    const [greeter] = deployableContracts(remixResult());
    const input = JSON.parse(standardInputFor(greeter, SOURCES));
    expect(input.settings).toMatchObject({
      optimizer: { enabled: true, runs: 1000 },
      evmVersion: "paris",
    });
    const again = solc.compile(JSON.stringify(input));
    const out = JSON.parse(again);
    const bytecode = out.contracts["contracts/Greeter.sol"].Greeter.evm.bytecode.object;
    expect(`0x${bytecode}`).toBe(greeter.bytecode);
  }, 60_000);

  it("says which source is missing rather than verifying the wrong thing", () => {
    const [greeter] = deployableContracts(remixResult());
    expect(() =>
      standardInputFor(greeter, { "contracts/Greeter.sol": SOURCES["contracts/Greeter.sol"] }),
    ).toThrow(/IGreeter\.sol/);
  });

  it("reports compile errors, and nothing deployable from a failed compile", () => {
    const broken = { "A.sol": { content: "pragma solidity ^0.8.20; contract A { function f( }" } };
    const result: RemixCompilation = {
      data: compile(broken, SETTINGS),
      source: { sources: broken },
    };
    expect(compileErrors(result).length).toBeGreaterThan(0);
    expect(deployableContracts(result)).toEqual([]);
    expect(deployableContracts(null)).toEqual([]);
  });
});
