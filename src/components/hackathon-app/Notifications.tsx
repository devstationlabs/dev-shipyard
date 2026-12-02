import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  CheckCheck,
  Flag,
  Heart,
  Megaphone,
  MessageSquare,
  Star,
  Trophy,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useMe } from "@/lib/users/client";
import {
  useMarkNotificationsRead,
  useNotifications,
  type NoteKind,
  type NoteView,
} from "@/lib/hackathons/notifications-client";
import { relative } from "@/lib/hackathons/format";
import { NOTE_TITLES } from "@/lib/hackathons/notifications";
import { cn } from "@/lib/utils";

// The bell in the hackathon app's header: invitations, teammates joining,
// shortlists, wins, comments, likes, new hackathons and updates from events
// you joined. A dropdown under the bell on wider screens; on phones a panel
// that drops down from the top, under the header, as in most mobile apps.

const ICON: Record<NoteKind, ReactNode> = {
  "new-hackathon": <Flag />,
  "team-invite": <UserPlus />,
  "team-joined": <Users />,
  shortlisted: <Star />,
  won: <Trophy />,
  comment: <MessageSquare />,
  reply: <MessageSquare />,
  like: <Heart />,
  "event-update": <Megaphone />,
};

/** The bell, for signed-in people; nothing otherwise. `clear` is the header
 *  sitting transparent over a dark hero. */
export function NotificationsBell({ clear }: { clear: boolean }) {
  const me = useMe();
  const signedIn = !!me.data?.user;
  const notes = useNotifications(signedIn);
  const mark = useMarkNotificationsRead();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || sheet.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  if (!signedIn) return null;
  const items = notes.data?.items ?? [];
  const unread = notes.data?.unread ?? 0;
  const toggle = () => {
    if (!open) void notes.refetch();
    setOpen((v) => !v);
  };

  const panel = (
    <Panel
      items={items}
      unread={unread}
      loading={notes.isLoading}
      error={notes.isError}
      onClose={() => setOpen(false)}
      onOpenItem={(n) => {
        if (n.unread) mark.mutate(n.id);
        setOpen(false);
      }}
      onReadAll={() => mark.mutate(undefined)}
    />
  );

  return (
    <div className="relative" ref={box}>
      <button
        onClick={toggle}
        className={cn(
          "relative flex h-9 w-9 items-center justify-center rounded-full transition-colors",
          clear ? "text-white hover:bg-white/10" : "text-foreground hover:bg-surface-2",
          open && (clear ? "bg-white/10" : "bg-surface-2"),
        )}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span
            className={cn(
              "absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground tabular-nums ring-2",
              clear ? "ring-transparent" : "ring-background",
            )}
            aria-hidden
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <>
          {/* Wider screens: a dropdown under the bell. */}
          <div
            role="dialog"
            aria-label="Notifications"
            className="absolute right-0 z-50 mt-2 hidden w-[380px] overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-xl sm:block"
          >
            {panel}
          </div>
          {/* Phones: a panel dropping down under the header, outside it (its
              backdrop blur would otherwise hold a fixed overlay inside it). */}
          {createPortal(
            <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px] sm:hidden">
              <div
                ref={sheet}
                role="dialog"
                aria-label="Notifications"
                className="absolute inset-x-2 top-[calc(4rem+env(safe-area-inset-top))] flex max-h-[calc(100dvh-5.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl animate-in fade-in slide-in-from-top-2 duration-200"
              >
                {panel}
              </div>
            </div>,
            document.body,
          )}
        </>
      )}
    </div>
  );
}

function Panel({
  items,
  unread,
  loading,
  error,
  onClose,
  onOpenItem,
  onReadAll,
}: {
  items: NoteView[];
  unread: number;
  loading: boolean;
  error: boolean;
  onClose: () => void;
  onOpenItem: (n: NoteView) => void;
  onReadAll: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-4">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[15px] font-medium text-foreground">Notifications</h2>
          {unread > 0 && <span className="text-xs text-meta">{unread} unread</span>}
        </div>
        <div className="flex items-center gap-1">
          {unread > 0 && (
            <button
              onClick={onReadAll}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/10"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
            </button>
          )}
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1.5 text-meta hover:bg-surface-2 sm:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain sm:max-h-[min(70vh,480px)]">
        {loading ? (
          <ul className="space-y-1 p-2" aria-hidden>
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex gap-3 px-2 py-2.5">
                <span className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-surface-2" />
                <span className="flex-1 space-y-2 pt-1">
                  <span className="block h-3 w-3/4 animate-pulse rounded bg-surface-2" />
                  <span className="block h-2.5 w-1/4 animate-pulse rounded bg-surface-2" />
                </span>
              </li>
            ))}
          </ul>
        ) : error && !items.length ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">
            Notifications could not be loaded. They will try again shortly.
          </p>
        ) : !items.length ? (
          <div className="px-6 py-12 text-center">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-meta">
              <Bell className="h-5 w-5" />
            </span>
            <p className="mt-3 text-[15px] font-medium text-foreground">You're all caught up</p>
            <p className="mx-auto mt-1 max-w-[260px] text-sm text-muted-foreground">
              Team invitations, results and updates from your hackathons will show up here.
            </p>
          </div>
        ) : (
          <ul className="p-1.5">
            {items.map((n) => (
              <li key={n.id}>
                <NoteLinkRow note={n} onOpen={() => onOpenItem(n)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function NoteLinkRow({ note, onOpen }: { note: NoteView; onOpen: () => void }) {
  const body = (
    <>
      <span
        className={cn(
          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full [&>svg]:h-4 [&>svg]:w-4",
          note.unread ? "bg-primary/10 text-primary" : "bg-surface-2 text-meta",
        )}
      >
        {ICON[note.kind] ?? <Bell />}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-sm",
            note.unread ? "font-semibold text-foreground" : "font-medium text-foreground/90",
          )}
        >
          {NOTE_TITLES[note.kind] ?? "Notification"}
        </span>
        <span
          className={cn(
            "mt-0.5 line-clamp-3 text-[13px] leading-snug",
            note.unread ? "text-foreground/85" : "text-muted-foreground",
          )}
          title={note.text}
        >
          {note.text}
        </span>
        <span className="mt-0.5 block text-xs text-meta">{relative(note.at)}</span>
      </span>
      {note.unread && (
        <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />
      )}
    </>
  );
  const cls = cn(
    "flex items-start gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-surface-2",
    note.unread && "bg-primary/[0.04]",
  );
  const l = note.link;
  if (l.to === "team")
    return (
      <Link
        to="/hackathons/teams/$teamId"
        params={{ teamId: l.id }}
        onClick={onOpen}
        className={cls}
      >
        {body}
      </Link>
    );
  if (l.to === "project")
    return (
      <Link
        to="/hackathons/p/$projectId"
        params={{ projectId: l.id }}
        onClick={onOpen}
        className={cls}
      >
        {body}
      </Link>
    );
  return (
    <Link
      to="/hackathons/$id"
      params={{ id: l.id }}
      search={l.tab && l.tab !== "overview" ? { tab: l.tab } : {}}
      onClick={onOpen}
      className={cls}
    >
      {body}
    </Link>
  );
}
