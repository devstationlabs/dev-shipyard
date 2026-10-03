import { useEffect, useState } from "react";

type PrivyUi = typeof import("./PrivyClient");
// Vite folds this to null for SSR, so Nitro never traverses the browser SDK.
const browserImport = import.meta.env.SSR ? null : () => import("./PrivyClient");
let loading: Promise<PrivyUi> | null = null;

export function usePrivyUi(enabled = true): PrivyUi | null {
  const [ui, setUi] = useState<PrivyUi | null>(null);
  useEffect(() => {
    if (!enabled || !browserImport) return;
    loading ??= browserImport();
    void loading.then(setUi);
  }, [enabled]);
  return enabled ? ui : null;
}
