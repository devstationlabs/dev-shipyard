import type { ComponentType } from "react";

// Pages that are built but not yet shown.
//
// The remaining route gates read this map. The primary sidebar now links only
// to the unified workspace and live destinations, so it has no "Soon" badges.
//
// Nothing here deletes a page. Removing an entry restores the real component.

export interface ComingSoonPage {
  label: string;
  /** What the page will do, in the words the page already uses about itself. */
  statement: string;
  icon: ComponentType<{ className?: string }>;
  /** Somewhere that works today. A placeholder with no way onward is a dead
   *  end, which is worse than the half-finished page it replaced. */
  instead: { label: string; to: string };
}

/**
 * Nothing is held back.
 *
 * Dashboard, Leaderboard and Marketplace all shipped: each reads real data and
 * says so honestly when there is none -- the leaderboard reports the explorer
 * as unreachable rather than inventing rankings, the dashboard derives
 * reputation only from deployments that cost gas, and a wallet's .qie names are
 * shown only when the QIE ID contract says it owns them. That was the bar for
 * taking the gate off, not the pages merely rendering.
 *
 * The map stays empty, and the route branches remain available if a page
 * needs to be gated again.
 */
export const COMING_SOON: Record<string, ComingSoonPage> = {};

export function isComingSoon(path: string): boolean {
  return path in COMING_SOON;
}

export function comingSoon(path: string): ComingSoonPage | null {
  return COMING_SOON[path] ?? null;
}
