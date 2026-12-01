import { create } from "zustand";

// Guided or full console, remembered per browser.
//
// A first visit used to land on a twelve-item developer console. "guided"
// shows a calm start screen and a four-item sidebar instead; "full" is the
// console as it was, one click away and remembered once chosen.
//
// Someone who already used DevStation in this browser (a saved network
// choice or wallet connection) starts in "full": the console they know should
// not rearrange itself under them. Everyone else starts guided.
//
// Like the network preference, the first render is deterministic ("guided"
// on server and client) and the stored choice is applied by hydrate(), so
// server and browser HTML agree.

export type ConsoleMode = "guided" | "full";

const KEY = "devstation-console-mode";
/** Keys only a real earlier visit writes: a network chosen, a wallet connected
 *  (wagmi's recentConnectorId; its main store is written on every first load,
 *  so it says nothing), a DevStation wallet made, or a deployment saved. */
const RETURNING_KEYS = [
  "devstation-network-pref",
  "devstation-wagmi.recentConnectorId",
  "devstation-burner-vault-v1",
  "devstation-projects-v1",
];

function readStored(): ConsoleMode {
  if (typeof window === "undefined") return "guided";
  try {
    const v = localStorage.getItem(KEY);
    if (v === "guided" || v === "full") return v;
    return RETURNING_KEYS.some((k) => localStorage.getItem(k) !== null) ? "full" : "guided";
  } catch {
    return "guided";
  }
}

interface ConsoleModeState {
  mode: ConsoleMode;
  hydrated: boolean;
  hydrate: () => void;
  setMode: (mode: ConsoleMode) => void;
}

export const useConsoleMode = create<ConsoleModeState>((set, get) => ({
  mode: "guided",
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    // Saved straight away: a new visitor who then creates a wallet writes the
    // very keys that mark a returning user, and must stay guided next time.
    get().setMode(readStored());
  },
  setMode: (mode) => {
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      /* the choice holds for this visit */
    }
    set({ mode, hydrated: true });
  },
}));
