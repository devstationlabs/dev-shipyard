import { create } from "zustand";
import {
  dropGrant,
  ensureGrant,
  setGateListener,
  setSignedIn,
  type WaitlistPlace,
} from "@/lib/coding-agent/grant";
import { authAction } from "@/lib/users/client";
import type { SelfView } from "@/lib/users/model";
import { useTheme } from "@/lib/theme";

// Who is signed in, for the Coding Agent.
//
// The agent has no login of its own: it uses DevStation accounts, the same
// ones as hackathon.devstation.online (lib/users, /api/auth). Sign-in happens
// in the console's own forms (AuthSheet), so the account session cookie is
// this host's. Once signed in with a confirmed email, the agent's session
// (/api/agent/session) is issued from it and renewed while the page is open.

export interface Account {
  id: string;
  email: string;
  /** The name on the DevStation account. */
  name: string | null;
  /** The theme in use on this browser. */
  theme: "light" | "dark" | null;
}

interface AuthState {
  ready: boolean;
  /** Accounts are always available; kept for the components that ask. */
  configured: boolean;
  account: Account | null;
  /** Signed in, but on the waitlist: the Coding Agent is closed or full. */
  waitlist: WaitlistPlace | null;
  init: () => void;
  /** Read the account session again (after signing in or out elsewhere). */
  refresh: () => Promise<void>;
  /** Save the name on the account, or the theme on this browser. */
  updateProfile: (patch: { name?: string; theme?: "light" | "dark" }) => Promise<string | null>;
  signOut: () => Promise<void>;
}

function accountOf(user: SelfView | null): Account | null {
  // An account whose email is not confirmed yet cannot use the agent: the
  // owner id comes from the email, so it must be the person's.
  if (!user?.email || !user.emailVerified) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name?.trim() ? user.name.trim() : null,
    theme: useTheme.getState().theme,
  };
}

/** The first name, for "Hi Denis." */
export function firstName(account: Account | null): string | null {
  if (!account) return null;
  const from = account.name ?? account.email.split("@")[0];
  const first = from.split(/[\s._-]+/)[0];
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : null;
}

/** Two letters for an avatar: "Denis Alem" is DA, "denis@x" is DE. */
export function initials(account: Account | null): string {
  if (!account) return "";
  const words = (account.name ?? account.email.split("@")[0]).split(/[\s._-]+/).filter(Boolean);
  const letters =
    words.length > 1 ? `${words[0][0]}${words[words.length - 1][0]}` : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}

/** How often the agent session is renewed while the page is open. */
const RENEW_MS = 10 * 60 * 1000;

let started = false;

async function readAccount(): Promise<Account | null> {
  const res = await fetch("/api/auth", { credentials: "same-origin" }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { user?: SelfView | null } | null;
  return accountOf(body?.user ?? null);
}

export const useAuth = create<AuthState>((set, get) => ({
  ready: false,
  configured: true,
  account: null,
  waitlist: null,

  init: () => {
    if (started) return;
    started = true;
    setGateListener((waitlist) => set({ waitlist }));
    void get().refresh();
    if (typeof window !== "undefined") {
      window.setInterval(() => {
        if (get().account) void get().refresh();
      }, RENEW_MS);
      window.addEventListener("focus", () => void get().refresh());
    }
  },

  refresh: async () => {
    const before = get().account;
    const account = await readAccount();
    set({ account, ready: true });
    setSignedIn(!!account);
    if (account) {
      await ensureGrant();
    } else if (before) {
      await dropGrant();
      set({ waitlist: null });
    }
  },

  updateProfile: async (patch) => {
    if (patch.theme) {
      useTheme.getState().setTheme(patch.theme);
      set((s) => (s.account ? { account: { ...s.account, theme: patch.theme! } } : s));
    }
    if (patch.name !== undefined) {
      const name = patch.name.trim().slice(0, 80);
      try {
        await authAction("profile", { profile: { name } });
      } catch (e) {
        return e instanceof Error ? e.message : "That did not work. Try again.";
      }
      set((s) => (s.account ? { account: { ...s.account, name: name || null } } : s));
    }
    return null;
  },

  signOut: async () => {
    // Ends the account session and, with it, the agent's (api.auth.ts clears
    // both cookies); the DELETE covers a session already gone.
    await authAction("logout").catch(() => undefined);
    await dropGrant();
    setSignedIn(false);
    set({ account: null, waitlist: null });
  },
}));
