import { create } from "zustand";

// Tutorial progress, kept in this browser: the learner's code, the steps they
// finished and the answers they picked. Read after mount (hydrate), like the
// other stores, so server and browser render the same first frame.

export interface TutorialProgress {
  code?: string;
  done: string[];
  answers: Record<string, number>;
  /** Contracts deployed in this tutorial, so a deploy done before the step's
   *  quiz is answered still counts after leaving or reloading the page. */
  deployed?: string[];
}

const KEY = "devstation-tutorials-v1";

function read(): Record<string, TutorialProgress> {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function write(all: Record<string, TutorialProgress>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* progress just isn't saved */
  }
}

interface State {
  hydrated: boolean;
  all: Record<string, TutorialProgress>;
  hydrate: () => void;
  get: (id: string) => TutorialProgress;
  setCode: (id: string, code: string) => void;
  answer: (id: string, step: string, choice: number) => void;
  complete: (id: string, step: string) => void;
  deploy: (id: string, contract: string) => void;
  reset: (id: string) => void;
}

const EMPTY: TutorialProgress = { done: [], answers: {} };

export const useTutorialProgress = create<State>((set, get) => {
  const update = (id: string, fn: (p: TutorialProgress) => TutorialProgress) => {
    const all = { ...get().all, [id]: fn(get().all[id] ?? EMPTY) };
    write(all);
    set({ all });
  };
  return {
    hydrated: false,
    all: {},
    hydrate: () => {
      if (!get().hydrated) set({ all: read(), hydrated: true });
    },
    get: (id) => get().all[id] ?? EMPTY,
    setCode: (id, code) => update(id, (p) => ({ ...p, code })),
    answer: (id, step, choice) =>
      update(id, (p) => ({ ...p, answers: { ...p.answers, [step]: choice } })),
    complete: (id, step) =>
      update(id, (p) => (p.done.includes(step) ? p : { ...p, done: [...p.done, step] })),
    deploy: (id, contract) =>
      update(id, (p) =>
        p.deployed?.includes(contract) ? p : { ...p, deployed: [...(p.deployed ?? []), contract] },
      ),
    reset: (id) => update(id, () => ({ ...EMPTY })),
  };
});
