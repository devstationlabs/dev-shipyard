import type { AppProject } from "@/lib/coding-agent/projects";
import { AgentSidebar } from "./AgentSidebar";
import { Drawer } from "./primitives";

// The menu behind the hamburger, on a phone or when the sidebar is folded
// away: the same sidebar as a wider screen keeps beside the work (projects,
// templates, credits, connected accounts, updates, the DevStation console),
// sliding in over the page.

export function AppDrawer({
  activeId,
  onOpen,
  onNew,
  onTemplates,
  onNews,
  newsDot,
  onSignIn,
  onClose,
}: {
  /** Kept for callers; the sidebar reads the projects itself. */
  projects?: AppProject[];
  activeId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onTemplates: () => void;
  /** Kept for callers; the account is a link in the sidebar. */
  onAccount?: () => void;
  onNews: () => void;
  newsDot?: boolean;
  onSignIn?: () => void;
  onClose: () => void;
}) {
  const go =
    <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A) => {
      onClose();
      fn(...a);
    };
  return (
    <Drawer onClose={onClose}>
      <AgentSidebar
        wide
        activeId={activeId}
        onOpen={go(onOpen)}
        onNew={go(onNew)}
        onTemplates={go(onTemplates)}
        onNews={go(onNews)}
        newsDot={newsDot}
        onSignIn={onSignIn ? go(onSignIn) : undefined}
        onFold={onClose}
      />
    </Drawer>
  );
}
