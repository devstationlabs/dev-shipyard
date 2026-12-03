import { beforeEach, describe, expect, it } from "bun:test";
import { english, generateMnemonic } from "viem/accounts";
import {
  MAX_ACCOUNTS,
  accountLabel,
  addAccount,
  readAccounts,
  rememberAddress,
  renameAccount,
  resetAccounts,
  setActiveAccount,
} from "./accounts";
import { accountFromMnemonic } from "./vault";

const data = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
  clear: () => data.clear(),
  key: () => null,
  length: 0,
} as Storage;

const A = "0x00000000000000000000000000000000000000aA";
const B = "0x00000000000000000000000000000000000000bB";

describe("wallet accounts list", () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = fakeStorage;
    data.clear();
  });

  it("starts at one account, the first, in use", () => {
    expect(readAccounts(A)).toEqual({
      primary: A.toLowerCase(),
      count: 1,
      active: 0,
      labels: {},
      addresses: { 0: A.toLowerCase() },
    });
  });

  it("remembers each account's address, and only valid ones", () => {
    addAccount(A);
    rememberAddress(A, 1, B);
    rememberAddress(A, 5, B);
    rememberAddress(A, 1, "not an address");
    expect(readAccounts(A).addresses).toEqual({ 0: A.toLowerCase(), 1: B.toLowerCase() });
  });

  it("adds accounts in order and uses the new one", () => {
    expect(addAccount(A).index).toBe(1);
    const { list, index } = addAccount(A);
    expect(index).toBe(2);
    expect(list).toMatchObject({ count: 3, active: 2 });
    expect(readAccounts(A).active).toBe(2);
  });

  it("switches only to accounts that exist", () => {
    addAccount(A);
    expect(setActiveAccount(A, 0).active).toBe(0);
    expect(() => setActiveAccount(A, 2)).toThrow();
    expect(() => setActiveAccount(A, -1)).toThrow();
  });

  it("keeps a list per wallet: another wallet starts again", () => {
    addAccount(A);
    expect(readAccounts(B)).toMatchObject({ count: 1, active: 0 });
    expect(resetAccounts(A)).toMatchObject({ count: 1, active: 0 });
  });

  it("names accounts, and an empty name goes back to the default", () => {
    addAccount(A);
    renameAccount(A, 1, "  Savings  ");
    let list = readAccounts(A);
    expect(accountLabel(list, 1)).toBe("Savings");
    expect(accountLabel(list, 0)).toBe("Account 1");
    renameAccount(A, 1, "  ");
    list = readAccounts(A);
    expect(accountLabel(list, 1)).toBe("Account 2");
  });

  it("caps the number of accounts", () => {
    for (let i = 1; i < MAX_ACCOUNTS; i++) addAccount(A);
    expect(() => addAccount(A)).toThrow();
  });

  it("reads a damaged or out-of-range list as one account", () => {
    data.set("devstation-wallet-accounts-v1", "{not json");
    expect(readAccounts(A).count).toBe(1);
    data.set(
      "devstation-wallet-accounts-v1",
      JSON.stringify({ primary: A.toLowerCase(), count: 3, active: 9, labels: { 7: "x" } }),
    );
    expect(readAccounts(A)).toMatchObject({ count: 3, active: 0, labels: {} });
  });
});

describe("accounts from one phrase", () => {
  it("index 0 is the wallet's first account and each index is a different account", () => {
    const m = generateMnemonic(english);
    const first = accountFromMnemonic(m);
    expect(accountFromMnemonic(m, 0).address).toBe(first.address);
    const second = accountFromMnemonic(m, 1);
    expect(second.address).not.toBe(first.address);
    expect(accountFromMnemonic(m, 1).address).toBe(second.address);
  });

  it("derives the standard path, as other wallets do for the same phrase", () => {
    // The well-known test phrase: its accounts are public test vectors.
    const m = "test test test test test test test test test test test junk";
    expect(accountFromMnemonic(m, 0).address).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
    expect(accountFromMnemonic(m, 1).address).toBe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
  });
});
