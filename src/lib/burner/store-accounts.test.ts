import { beforeEach, describe, expect, it } from "bun:test";
import { PASSWORD_NEEDED, useBurner } from "./store";
import { accountFromMnemonic } from "./vault";
import { getBurnerAccount } from "./connector";

// The wallet's accounts through the store, as the Wallet page uses them. Bun
// has no IndexedDB, so no unlocked session is kept here: every account change
// needs the password, which is the path a browser takes when its session is
// gone.

const data = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
  clear: () => data.clear(),
  key: () => null,
  length: 0,
} as Storage;

const PASSWORD = "correct horse battery staple 9";

describe("wallet accounts in the store", () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = fakeStorage;
    data.clear();
    useBurner.setState({
      exists: false,
      unlocked: false,
      address: null,
      accounts: null,
      quick: false,
    });
  });

  it("adds, switches and keeps the account in use across lock and unlock", async () => {
    const phrase = await useBurner.getState().createWallet(PASSWORD);
    const first = accountFromMnemonic(phrase).address;
    const second = accountFromMnemonic(phrase, 1).address;
    expect(useBurner.getState().address).toBe(first);

    await expect(useBurner.getState().addAccount()).rejects.toThrow(PASSWORD_NEEDED);
    await useBurner.getState().addAccount(PASSWORD);
    expect(useBurner.getState().address).toBe(second);
    expect(getBurnerAccount()?.address).toBe(second);
    expect(useBurner.getState().accounts).toMatchObject({ count: 2, active: 1 });
    expect(useBurner.getState().accounts?.addresses).toEqual({
      0: first.toLowerCase(),
      1: second.toLowerCase(),
    });

    useBurner.getState().lock();
    await useBurner.getState().unlock(PASSWORD);
    expect(useBurner.getState().address).toBe(second);

    await useBurner.getState().switchAccount(0, PASSWORD);
    expect(useBurner.getState().address).toBe(first);
    expect(getBurnerAccount()?.address).toBe(first);
  });

  it("refuses a wrong password and an account that does not exist", async () => {
    await useBurner.getState().createWallet(PASSWORD);
    await expect(useBurner.getState().addAccount("wrong password!!")).rejects.toThrow();
    await expect(useBurner.getState().switchAccount(3, PASSWORD)).rejects.toThrow();
    expect(useBurner.getState().accounts).toMatchObject({ count: 1, active: 0 });
  });

  it("a new wallet starts again at one account, and removing it forgets the list", async () => {
    await useBurner.getState().createWallet(PASSWORD);
    await useBurner.getState().addAccount(PASSWORD);
    await useBurner.getState().createWallet(PASSWORD, { overwrite: true });
    expect(useBurner.getState().accounts).toMatchObject({ count: 1, active: 0 });
    useBurner.getState().remove();
    expect(useBurner.getState().accounts).toBeNull();
    expect(useBurner.getState().address).toBeNull();
  });
});
