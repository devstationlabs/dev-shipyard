import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Box,
  Bug,
  ChevronDown,
  Eye,
  FlaskConical,
  FolderUp,
  Github,
  GitPullRequest,
  Hammer,
  LoaderCircle,
  ImagePlus,
  Lightbulb,
  Pencil,
  Plus,
  Rocket,
  Terminal,
  TriangleAlert,
  LogIn,
  X,
  Clock3,
} from "lucide-react";
import { SplitLayout } from "./SplitLayout";
import { ActivityPane } from "@/components/coding-agent/ActivityPane";
import { CodePane } from "@/components/coding-agent/CodePane";
import { Composer, ToolChip } from "@/components/coding-agent/Composer";
import { BuildersDialog, GithubDialog } from "@/components/coding-agent/dialogs";
import { AppDrawer } from "@/components/coding-agent/AppDrawer";
import { AgentFrame, AgentSidebar } from "@/components/coding-agent/AgentSidebar";
import { AuthSheet } from "@/components/coding-agent/AuthSheet";
import { templateFiles, type AppTemplate } from "@/lib/coding-agent/app-templates";
import { templateSnapshot, type CommunityTemplate } from "@/lib/coding-agent/community-templates";
import {
  connectError,
  fetchConnectors,
  providerName,
  countVisit,
  fetchAccess,
  type Access,
} from "@/lib/coding-agent/account-client";
import {
  MAX_ATTACHMENTS,
  imagesFrom,
  prepareImage,
  type Attachment,
} from "@/lib/coding-agent/images";
import { memoryFromTurns } from "@/lib/coding-agent/conversation-memory";
import { splitSuggestions } from "@/lib/coding-agent/suggestions";
import { WelcomeSheet } from "@/components/coding-agent/WelcomeSheet";
import { ModeButton, ModeSheet, ModelButton, ModelSheet } from "@/components/coding-agent/pickers";
import { Landing, type HomeTab } from "@/components/coding-agent/Landing";
import {
  Dropdown,
  MenuItem,
  MenuLabel,
  Modal,
  inputClass,
  primaryButton,
} from "@/components/coding-agent/primitives";
import { ProjectSheet } from "@/components/coding-agent/sheets";
import { PreviewPane } from "@/components/coding-agent/PreviewPane";
import {
  BackToChatButton,
  PreviewButton,
  TabBar,
  TopBar,
  type View,
} from "@/components/coding-agent/TopBar";
import { AssistantMessage, LiveTurn, UserMessage } from "@/components/coding-agent/Transcript";
import { FeedbackPopup } from "@/components/coding-agent/FeedbackPrompt";
import {
  nameFromPrompt,
  useProjects,
  type AppProject,
  type ProjectTurn,
} from "@/lib/coding-agent/projects";
import { downloadZip } from "@/lib/appgen/zip";
import { filesUnder, localPreviewPlan } from "@/lib/coding-agent/local-preview";
import {
  buildPhases,
  compactTimeline,
  elapsed,
  liveStatus,
  pendingQuestion,
  type AgentEvent,
  type AgentQuestion,
  type SavedStep,
} from "@/lib/coding-agent/steps";
import { ShotSource } from "@/lib/coding-agent/shots";
import { QuestionPanel } from "@/components/coding-agent/QuestionPanel";
import { getWorkspace, postWorkspace, slugOf } from "@/lib/coding-agent/workspace-client";
import { useAuth } from "@/hooks/useAuth";
import { BuildStage } from "./BuildStage";
import { pageHref } from "./PageShell";
import { agentPath } from "@/lib/coding-agent/paths";
import { startProjectSync } from "@/lib/coding-agent/project-sync";
import { getPreference, setPreference } from "@/lib/consent";
import {
  AUTO_MODEL,
  PICKER_DEFAULT,
  MODEL_IDS,
  isPremiumModel,
  type AgentMode,
} from "@/lib/coding-agent/models";
import { useIsMobile } from "@/hooks/useIsMobile";
import { docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// The Coding Agent: one conversation, one workspace, anything.
//
// It is the CLI's agent running on DevStation's runner. Start from nothing, from
// a public GitHub repository, from files or a folder you drop in, or from one of
// your apps, and keep talking to it. It writes code, runs commands, installs
// packages and tests its work in a sandbox; anything with a web page gets a
// live preview. GitHub is only asked for when you push or open a pull request.
//
// The layout follows the builders people already know. The first screen is one
// big prompt with your projects underneath (Lovable, Base44). A project opens
// into a bar across the top (switch project; Preview, Code or Activity; Share,
// GitHub, Publish), the conversation on the left and the work on the right.
// The conversation reads like Claude Code on the web: the agent's checklist,
// every tool call as a step you can open to see the command and its output,
// and the files a turn changed as chips that open them.

/** Most screenshots one saved turn keeps (each a ~30 KB JPEG). */
const MAX_SAVED_SHOTS = 4;
/** The largest screenshot kept with a saved turn (under the stored limit). */
const MAX_SAVED_SHOT_CHARS = 100_000;

/** A finished turn's steps, with its newest screenshots fetched and kept as
 *  pictures, so the conversation still shows them once the workspace moves on. */
async function withShots(workspaceId: string, steps: SavedStep[]): Promise<SavedStep[]> {
  const named = steps.filter((s) => s.shot && !s.shot.startsWith("data:"));
  const keep = new Set(named.slice(-MAX_SAVED_SHOTS));
  const pictures = await Promise.all(
    [...keep].map(async (s) => {
      const res = await getWorkspace(workspaceId, `shot=${encodeURIComponent(s.shot!)}`);
      const body = (await res?.json().catch(() => null)) as { data?: string } | null;
      // A thumbnail is 640px wide and usually 10-40 KB; a photo-heavy page can
      // run far larger, and browser storage is small, so those are not kept.
      const ok = body?.data && body.data.length <= MAX_SAVED_SHOT_CHARS;
      return [s, ok ? `data:image/jpeg;base64,${body!.data}` : null] as const;
    }),
  );
  const found = new Map(pictures);
  return steps.map((s) => {
    if (!s.shot || s.shot.startsWith("data:")) return s;
    const picture = found.get(s);
    const { shot: _name, ...rest } = s;
    return picture ? { ...rest, shot: picture } : rest;
  });
}

/** The project named in the address, if it is one of yours. */
function projectInAddress(): string | null {
  const id = new URLSearchParams(window.location.search).get("project");
  return id && useProjects.getState().projects.some((p) => p.id === id) ? id : null;
}

/** The publish page for a project, with the agent's chosen name. */
function publishPath(projectId: string, slug?: string, auto = false): string {
  const q = new URLSearchParams({ project: projectId });
  if (slug) q.set("slug", slug);
  if (auto) q.set("auto", "1");
  return `/publish?${q.toString()}`;
}

/** Did the person ask, in their recent messages, for the app to go live? */
function askedToPublish(turns: { role: string; text: string }[]): boolean {
  return turns
    .filter((t) => t.role === "user")
    .slice(-6)
    .some((t) =>
      /\b(publish|go live|goes live|put (it |this )?(live|online)|make it live|host (it|this))\b/i.test(
        t.text,
      ),
    );
}

interface Handoff {
  tool: string;
  args: Record<string, unknown>;
}

interface WorkspaceView {
  id: string;
  /** When the current or last turn started (the server's clock). */
  turnStartedAt?: number;
  /** When the server last changed it (its clock), to correct for skew. */
  updatedAt?: number;
  /** Background commands still running. */
  jobs?: number;
  /** Tokens reasoned since the last step. */
  thinking?: number;
  phase: "idle" | "running" | "error" | "cancelled";
  status: string;
  prompt: string;
  reply: string;
  events: AgentEvent[];
  turns: number;
  steps: number;
  costUsd: number;
  changed: string[];
  handoffs: Handoff[];
  error: string | null;
  revision: number;
  fileCount: number;
  source: { kind: "blank" | "files" | "github"; repo?: string; ref?: string };
  preview: {
    phase: "none" | "building" | "ready" | "error" | "unsupported";
    revision: number;
    message: string | null;
    /** Refreshed mid-run (the preview follows the agent as it works). */
    live?: number;
  };
  /** Messages waiting on the runner for the turn before them. */
  queue?: { id: string; prompt: string; at: number }[];
  /** The last few finished turns, for catching up after being away. */
  recent?: {
    turn: number;
    prompt: string;
    reply: string;
    phase: "idle" | "running" | "error" | "cancelled";
    error: string | null;
    changed: string[];
    timeline: SavedStep[];
    at: number;
  }[];
}

type Source = NonNullable<AppProject["source"]>;
type Starter =
  | { kind: "blank" }
  | { kind: "github"; repo: string }
  | { kind: "files"; files: Record<string, string>; label: string };

const MODEL_PREF = "devstation-agent-model";
const MODE_PREF = "devstation-agent-mode";

/** When the updates sheet was last opened, for the dot on the bell. */
const NEWS_SEEN_KEY = "devstation-agent-news-seen";

const SKIP_UPLOAD = /(^|\/)(node_modules|\.git|dist|build|\.next|\.turbo|\.venv|__pycache__)\//;

/** Quick asks for a project that has files but no conversation yet. */
const FIRST_ASKS: {
  label: string;
  prompt: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    label: "Explain this project",
    prompt: "Explain how this project works and how it is laid out.",
    icon: Lightbulb,
  },
  {
    label: "Find and fix bugs",
    prompt: "Look for bugs in this project, fix the real ones and tell me what you changed.",
    icon: Bug,
  },
  {
    label: "Add tests",
    prompt: "Add tests for the most important behaviour and make sure they pass.",
    icon: FlaskConical,
  },
];

/** Text files from a file or folder picker, skipping dependencies, build output
 *  and anything binary or too large to be worth handing an agent. */
async function readUploads(
  list: FileList,
): Promise<{ files: Record<string, string>; skipped: number }> {
  const files: Record<string, string> = {};
  let skipped = 0;
  let bytes = 0;
  const entries = Array.from(list);
  const rootPrefix = (() => {
    const paths = entries.map(
      (f) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    );
    const first = paths[0]?.split("/")[0];
    return first && paths.every((p) => p.startsWith(`${first}/`)) ? `${first}/` : "";
  })();
  for (const file of entries) {
    const rel = (
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    ).slice(rootPrefix.length);
    if (!rel || SKIP_UPLOAD.test(rel) || file.size > 1024 * 1024) {
      skipped++;
      continue;
    }
    const text = await file.text();
    if (text.slice(0, 8000).includes("\0")) {
      skipped++;
      continue;
    }
    bytes += text.length;
    if (bytes > 5 * 1024 * 1024 || Object.keys(files).length >= 3000) {
      skipped++;
      continue;
    }
    files[rel] = text;
  }
  return { files, skipped };
}

/** A message typed while the agent was working, waiting to be sent. */
interface QueuedMessage {
  /** The project it was typed in: it is only ever sent there. */
  projectId: string | null;
  text: string;
  pictures: Attachment[];
}

export function CodingAgentPage() {
  // Who is signed in (email, through Supabase). Their email doubles as the
  // project owner label kept in this browser.
  const account = useAuth((s) => s.account);
  const user = account?.email;
  const projects = useProjects((s) => s.projects);
  const activeId = useProjects((s) => s.activeId);
  const project = projects.find((p) => p.id === activeId) ?? null;

  const [view, setView] = useState<WorkspaceView | null>(null);
  const [dist, setDist] = useState<Record<string, string> | null>(null);
  // The preview's images and fonts, as base64. Held here and not saved with the
  // project: browser storage would fill up, and the next poll fetches them.
  const [assets, setAssets] = useState<Record<string, string>>({});
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [tab, setTab] = useState<View>("preview");
  const [starter, setStarter] = useState<Starter>({ kind: "blank" });
  const [repoInput, setRepoInput] = useState("");
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [autoPublish, setAutoPublish] = useState<{ projectId: string; slug: string } | null>(null);
  const [dialog, setDialog] = useState<null | "push" | "pr" | "builders" | "publish">(null);
  const [prepareNote, setPrepareNote] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(true);
  const [sheet, setSheet] = useState<
    | null
    | "drawer"
    | "account"
    | "news"
    | "more"
    | "auth"
    | "model"
    | "mode"
    | "welcome"
    | "name"
    | "upgrade"
    | "connectors"
  >(null);
  // The model and mode for the next message. Remembered only with consent
  // to preference storage (lib/consent.ts).
  const [model, setModelState] = useState<string>(PICKER_DEFAULT);
  const [mode, setModeState] = useState<AgentMode>("build");
  // The account's plan and launch credit, which decide the premium models.
  const [access, setAccess] = useState<Access | null>(null);
  // Pictures waiting to go with the next message, and messages typed while
  // the agent was working, sent one after another as each turn ends.
  const [pictures, setPictures] = useState<Attachment[]>([]);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  /** This device's clock minus the server's. */
  const clockSkew = useRef(0);
  /** A finished turn is being recorded: it still counts as busy. */
  const [absorbingTurn, setAbsorbingTurn] = useState(false);
  const addPictures = async (files: File[]) => {
    const room = MAX_ATTACHMENTS - pictures.length;
    if (room <= 0) return toast.error(`At most ${MAX_ATTACHMENTS} pictures per message.`);
    const ready: Attachment[] = [];
    for (const file of files.slice(0, room)) {
      try {
        ready.push(await prepareImage(file));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "That picture could not be read.");
      }
    }
    setPictures((p) => [...p, ...ready].slice(0, MAX_ATTACHMENTS));
  };
  useEffect(() => {
    const m = getPreference(MODEL_PREF);
    if (m && (m === AUTO_MODEL || MODEL_IDS.includes(m))) setModelState(m);
    if (getPreference(MODE_PREF) === "plan") setModeState("plan");
  }, []);
  // A model remembered from before that cannot run now: a premium one locked
  // for this account (credit used up, Pro ended), or one this deployment has
  // no key for. Back to Auto, rather than looking chosen and failing at send.
  useEffect(() => {
    if (!access) return;
    const locked = isPremiumModel(model) && !access.premium;
    const missing = access.models?.unavailable.includes(model) ?? false;
    if (locked || missing) setModelState(PICKER_DEFAULT);
  }, [access, model]);

  const setModel = (m: string) => {
    setModelState(m);
    setPreference(MODEL_PREF, m);
  };
  const setMode = (m: AgentMode) => {
    setModeState(m);
    setPreference(MODE_PREF, m);
  };
  const [homeTab, setHomeTab] = useState<HomeTab>("recent");
  const [renaming, setRenaming] = useState<string | null>(null);
  /** On a phone: the one pane on screen. */
  const [pane, setPane] = useState<"chat" | View>("chat");
  const [newsSeen, setNewsSeen] = useState(0);
  const folderInput = useRef<HTMLInputElement | null>(null);
  const pictureInput = useRef<HTMLInputElement | null>(null);
  const mobile = useIsMobile();
  /** The workbench's view: the phone's pane, or the desktop switch. */
  const shownTab: View = mobile ? (pane === "chat" ? "preview" : pane) : tab;
  const preparing = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Follow new output only while the reader is at the bottom: scrolling up to
  // read an earlier step should not be yanked back down by the next one.
  const stickToBottom = useRef(true);
  // The account's own pages (account, connected accounts, credits, updates)
  // open as pages, with a way back to exactly here.
  const navigate = useNavigate();
  const goTo = useCallback(
    (path: string) => void navigate({ href: pageHref(agentPath(path)) }),
    [navigate],
  );
  const previewSeen = useRef<string>("");

  useEffect(() => {
    setNewsSeen(Number(getPreference(NEWS_SEEN_KEY)) || 0);
    useAuth.getState().init();
    countVisit();
  }, []);

  // Projects follow the account: saved to the server as they change, and
  // brought down on any other device signed in to it.
  useEffect(() => {
    if (!user) return;
    return startProjectSync(user, {
      onTooLarge: (name) =>
        toast.error(
          `${name} is too large to save across devices. It is still saved in this browser.`,
        ),
    });
  }, [user]);

  // A new account has no name yet: ask for it, and for a theme, once.
  const welcomed = useRef(false);
  useEffect(() => {
    if (account && !account.name && !welcomed.current) {
      welcomed.current = true;
      setSheet("welcome");
    }
  }, [account]);

  useEffect(() => {
    // The open project is the one in the address (?project=<id>), the way an
    // app builder keeps a link per project: refreshing stays where you are,
    // and the bare address is always the home screen. Read once this
    // browser's copy of the projects has loaded.
    void useProjects
      .getState()
      .hydrate()
      .then(() => useProjects.setState({ activeId: projectInAddress() }));
    // ?tab=templates (the sidebar's link from another page) opens on them.
    if (new URLSearchParams(window.location.search).get("tab") === "templates") {
      setHomeTab("templates");
    }
    const onBack = () => useProjects.setState({ activeId: projectInAddress() });
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  // Keep the address in step with the open project, as a history entry, so
  // Back returns from a project to the home screen.
  const addressSynced = useRef(false);
  useEffect(() => {
    const { hydrated, activeId: current } = useProjects.getState();
    if (!hydrated) return;
    const params = new URLSearchParams(window.location.search);
    const first = !addressSynced.current;
    addressSynced.current = true;
    if ((params.get("project") ?? null) === current) return;
    if (current) params.set("project", current);
    else params.delete("project");
    const qs = params.toString();
    const next = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    if (first) window.history.replaceState(null, "", next);
    else window.history.pushState(null, "", next);
  }, [activeId]);

  // Opened from a builder invite: ?join=<workspace>&name=<app>. Waits for a
  // sign-in, because joining is checked against the account the owner added.
  // Back from the publish page's "Ask the agent": deploy to the person's own
  // hosting, once the project is open.
  const deployAsked = useRef(false);
  useEffect(() => {
    if (deployAsked.current || !project || !user) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("deploy") !== "own") return;
    deployAsked.current = true;
    params.delete("deploy");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    void deployToOwnHosting();
    // deployToOwnHosting is recreated each render; the project and the
    // account decide when this runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, user]);

  // Back from connecting an account (api/oauth): say how it went, show the
  // connections, and take the outcome out of the address.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const failed = params.get("connect_error");
    if (!connected && !failed) return;
    const provider = params.get("provider");
    for (const k of ["connected", "connect_error", "provider"]) params.delete(k);
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    if (connected) {
      toast.success(`${providerName(connected)} is connected. The agent can use it now.`);
    } else {
      toast.error(connectError(failed!, provider));
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const join = params.get("join");
    if (!join) return;
    const name = params.get("name");
    params.delete("join");
    params.delete("name");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    void (async () => {
      await useProjects.getState().hydrate();
      const store = useProjects.getState();
      const existing = store.projects.find((p) => p.workspaceId === join);
      if (existing) return store.open(existing.id);
      const result = await postWorkspace({ action: "join", id: join });
      if (!result.ok) {
        toast.error(String(result.data.message ?? "Could not open that app."));
        return;
      }
      const ws = result.data.workspace as WorkspaceView;
      const id = store.create(name || "Shared app", user);
      store.update(id, {
        files: (result.data.files as Record<string, string>) ?? {},
        workspaceId: ws.id,
        workspaceTurns: ws.turns,
        source: ws.source,
        role: result.data.role === "owner" ? "owner" : "builder",
        shared: true,
      });
      toast.success("You are building on this app. Its files, preview and agent are shared.");
    })();
  }, [user]);

  const files = useMemo(() => project?.files ?? {}, [project?.files]);
  const turns: ProjectTurn[] = project?.turns ?? [];
  const running = view?.phase === "running";

  // Plan and credit: on sign-in, and again after each turn (credit is spent
  // at the cost of the turn that just finished).
  useEffect(() => {
    if (!user) return setAccess(null);
    if (running) return;
    let live = true;
    void fetchAccess().then((a) => live && setAccess(a));
    return () => {
      live = false;
    };
  }, [user, running]);

  // Queued messages go out one at a time, each when the turn before has
  // ended and been recorded, and only in the project they were typed in. One
  // that cannot be sent (signed out, model locked) stays in the queue.
  const draining = useRef(false);
  useEffect(() => {
    if (running || sending || absorbingTurn || draining.current) return;
    const next = queue.find((q) => q.projectId === activeId);
    if (!next) return;
    draining.current = true;
    void send(undefined, undefined, next)
      .then((sent) => {
        if (sent) setQueue((all) => all.filter((q) => q !== next));
      })
      .finally(() => {
        draining.current = false;
      });
    // send is recreated every render; the queue and turn state drive this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, sending, absorbingTurn, queue, activeId]);
  const building = view?.preview.phase === "building";
  const localPlan = useMemo(() => localPreviewPlan(files), [files]);
  const shared = !!(project?.shared || project?.role === "builder");

  useEffect(() => {
    setView(null);
    setHandoffs([]);
    setOpenFile(null);
    // What was typed and attached belongs to the project it was typed in.
    setInput("");
    setPictures([]);
    setAbsorbingTurn(false);
    previewSeen.current = "";
    stickToBottom.current = true;
    setDist(project?.dist ?? null);
    setAssets({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // Record a finished turn once, whether this tab saw it start or not, into
  // the project that owns the workspace (by id: the person may have opened
  // another project meanwhile). One recording per turn at a time.
  const absorbing = useRef(new Set<string>());
  /** What the chat shows with a message waiting on the runner (its pictures,
   *  Plan mode), by queue id, until it starts. */
  const queuedMeta = useRef(new Map<string, { plan?: boolean; thumbs?: string[] }>());
  const absorb = useCallback(async (next: WorkspaceView) => {
    const owner = useProjects.getState().projects.find((p) => p.workspaceId === next.id);
    if (!owner) return;
    const projectId = owner.id;
    const store = useProjects.getState();
    const isOpen = () => useProjects.getState().activeId === projectId;

    // Every turn that has finished since this browser last looked, oldest
    // first: with messages waiting on the runner, several can finish while
    // nobody watches, and each reply belongs in the conversation. The latest
    // finished turn, when nothing runs after it, is the one the view itself
    // describes in full; earlier ones come from the runner's recent list.
    const seen = owner.workspaceTurns ?? 0;
    const finished = next.turns;
    const key = `${next.id}#${finished}`;
    if (finished > seen && !absorbing.current.has(key)) {
      absorbing.current.add(key);
      if (isOpen()) setAbsorbingTurn(true);
      try {
        const res = await getWorkspace(next.id, "files=1");
        const body = (await res?.json().catch(() => null)) as {
          files?: Record<string, string>;
        } | null;

        type Finished = {
          turn: number;
          prompt: string;
          phase: WorkspaceView["phase"];
          reply: string;
          error: string | null;
          changed: string[];
          steps: SavedStep[];
          question: AgentQuestion | null;
        };
        const records: Finished[] = [];
        for (const r of [...(next.recent ?? [])].sort((a, b) => a.turn - b.turn)) {
          if (r.turn <= seen || r.turn > finished) continue;
          const whole = r.turn === finished && next.phase !== "running";
          records.push({
            turn: r.turn,
            prompt: r.prompt,
            phase: r.phase,
            reply: r.reply,
            error: r.error,
            changed: r.changed,
            steps: whole ? compactTimeline(next.events ?? []) : r.timeline,
            question: whole && r.phase !== "error" ? pendingQuestion(next.events ?? []) : null,
          });
        }
        // A runner from before the recent list: only the latest is known.
        if (!records.length && next.phase !== "running") {
          records.push({
            turn: finished,
            prompt: next.prompt,
            phase: next.phase,
            reply: next.reply,
            error: next.error,
            changed: next.changed,
            steps: compactTimeline(next.events ?? []),
            question: next.phase === "error" ? null : pendingQuestion(next.events ?? []),
          });
        }
        if (!records.length) return;
        const withPictures = await Promise.all(records.map((r) => withShots(next.id, r.steps)));

        // Read the project again just before saving: a message sent in the
        // meantime must not be overwritten by this older copy.
        const latest = useProjects.getState().projects.find((p) => p.id === projectId);
        if (!latest || latest.workspaceId !== next.id || finished <= (latest.workspaceTurns ?? 0)) {
          return;
        }
        let turns = latest.turns;
        records.forEach((r, n) => {
          if (r.turn <= (latest.workspaceTurns ?? 0)) return;
          const failed = r.phase === "error";
          const text =
            r.phase === "cancelled"
              ? r.reply || "Stopped."
              : failed
                ? r.error || "That did not work."
                : r.reply ||
                  (r.changed.length ? `Changed ${r.changed.length} file(s).` : "Finished.");
          // The reply goes right after the message it answers (the earliest
          // one still unanswered, as messages run in the order sent).
          let at = -1;
          for (let i = 0; i < turns.length; i++) {
            if (
              turns[i].role === "user" &&
              turns[i].text === r.prompt &&
              turns[i + 1]?.role !== "assistant"
            ) {
              at = i;
              break;
            }
          }
          const asked = at >= 0 ? turns[at] : null;
          const reply: ProjectTurn = {
            role: "assistant",
            text,
            changed: r.changed,
            failed,
            ...(withPictures[n].length ? { steps: withPictures[n] } : {}),
            // Answering a Plan message: the reply is a plan to approve.
            ...(asked?.plan ? { plan: true } : {}),
            ...(r.question ? { question: r.question } : {}),
          };
          turns =
            at >= 0
              ? [...turns.slice(0, at + 1), reply, ...turns.slice(at + 1)]
              : // A turn another builder (or another device) started arrives
                // here without its question.
                [...turns, ...(r.prompt ? [{ role: "user" as const, text: r.prompt }] : []), reply];
        });
        store.update(projectId, {
          ...(body?.files ? { files: body.files } : {}),
          workspaceTurns: finished,
          turns,
        });
        if (isOpen() && next.phase !== "running") {
          const handed = next.handoffs ?? [];
          setHandoffs(handed);
          // The person asked for it to be published: open publishing with the
          // agent's chosen name, and it publishes by itself (once per turn).
          const pub = handed.find((h) => h.tool === "publish_app");
          if (pub && next.phase === "idle" && askedToPublish(turns)) {
            setAutoPublish({ projectId, slug: String(pub.args.slug ?? "") });
          }
        }
      } finally {
        absorbing.current.delete(key);
        setAbsorbingTurn(false);
      }
    }

    // A message that waited on the runner joins the conversation when it
    // starts, above the work it set going (sent from here or elsewhere).
    if (next.phase === "running" && next.prompt) {
      const latest = useProjects.getState().projects.find((p) => p.id === projectId);
      const shown = latest?.turns.some(
        (t, i, all) =>
          t.role === "user" && t.text === next.prompt && all[i + 1]?.role !== "assistant",
      );
      if (latest && !shown && (latest.workspaceTurns ?? 0) >= next.turns) {
        const meta = [...queuedMeta.current.entries()].find(
          ([qid]) => !(next.queue ?? []).some((q) => q.id === qid),
        );
        if (meta) queuedMeta.current.delete(meta[0]);
        store.update(projectId, {
          turns: [
            ...latest.turns,
            {
              role: "user",
              text: next.prompt,
              ...(meta?.[1].plan ? { plan: true } : {}),
              ...(meta?.[1].thumbs?.length ? { images: meta[1].thumbs } : {}),
            },
          ],
        });
      }
    }

    const previewKey = `${next.id}:${next.preview.revision}:${next.preview.live ?? 0}`;
    if (next.preview.phase === "ready" && previewSeen.current !== previewKey && isOpen()) {
      previewSeen.current = previewKey;
      const res = await getWorkspace(next.id, "preview=1");
      const body = (await res?.json().catch(() => null)) as {
        dist?: Record<string, string>;
        assets?: Record<string, string>;
      } | null;
      if (body?.dist && isOpen()) {
        setDist(body.dist);
        setAssets(body.assets ?? {});
        // Kept with the project only once the turn is over: a live update
        // during a run would rewrite the whole store every few seconds.
        if (next.phase !== "running") store.update(projectId, { dist: body.dist });
      }
    }
  }, []);

  // Reattach and poll. The work runs on the runner, so a refresh or a closed
  // tab loses nothing; this only reads where it has got to.
  const workspaceId = project?.workspaceId ?? null;
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      const res = await getWorkspace(workspaceId);
      if (!alive) return;
      if (res?.status === 404 || res?.status === 403) {
        // Gone (swept after weeks idle), or not this account's. The files are
        // still here, so the next message starts a fresh workspace from them.
        setView(null);
        const state = useProjects.getState();
        const owner = state.projects.find((p) => p.workspaceId === workspaceId);
        if (owner && res.status === 404)
          state.update(owner.id, { workspaceId: null, workspaceTurns: 0 });
        return;
      }
      const body = (await res?.json().catch(() => null)) as {
        workspace?: WorkspaceView;
        asleep?: boolean;
      } | null;
      // Asleep: its machine is snapshotted and nothing is running. Not woken
      // just to be looked at; the next message wakes it.
      if (body?.asleep) return;
      if (body?.workspace) {
        // Recorded first, then shown: the turn reads as running until its
        // reply is in the conversation, so nothing is sent in between and the
        // chat never goes blank.
        await absorb(body.workspace);
        if (!alive) return;
        // The server's clock against this one, so the running timer is right
        // on a device whose clock is off.
        if (body.workspace.updatedAt) clockSkew.current = Date.now() - body.workspace.updatedAt;
        setView(body.workspace);
        const busy =
          body.workspace.phase === "running" || body.workspace.preview.phase === "building";
        // Shared: keep an eye out for another builder's turns, slowly.
        if (!busy) {
          if (shared) timer = setTimeout(() => void tick(), 8000);
          return;
        }
      }
      timer = setTimeout(() => void tick(), 1500);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [workspaceId, view?.turns, sending, absorb, shared]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTo({ top: el.scrollHeight });
  }, [turns.length, view?.reply, view?.status, view?.events?.length, sending]);

  const sourceFor = (p: AppProject): Source =>
    p.source ?? { kind: Object.keys(p.files).length ? "files" : "blank" };

  /** The project's conversation so far, for a new machine to remember. */
  const memoryOf = (p: AppProject) => memoryFromTurns(p.turns);

  const restoreBody = (p: AppProject) => {
    const src = sourceFor(p);
    if (Object.keys(p.files).length > 0)
      return { kind: "files", files: p.files, repo: src.repo, ref: src.ref };
    if (src.kind === "github" && src.repo) return { kind: "github", repo: src.repo, ref: src.ref };
    return { kind: "blank" };
  };

  // An app that arrived with its files -- cloned or bought on the marketplace,
  // remixed, uploaded -- previews as soon as it is opened. A plain page renders
  // in the browser (localPlan "static"); one that needs a build gets a
  // workspace from its files and a build, with no prompt. Opening a project
  // never means starting it again.
  useEffect(() => {
    setPrepareNote(null);
    if (!project || dist || running || sending || localPlan.kind !== "build") return;
    if (!user) {
      setPrepareNote("Sign in with your email to build this app's preview.");
      return;
    }
    if (project.workspaceId && !view) return; // still reading the workspace
    if (view && view.preview.phase !== "none") return;
    const key = `${project.id}:${project.workspaceId ?? "new"}`;
    if (preparing.current === key) return;
    preparing.current = key;
    void (async () => {
      let id = project.workspaceId ?? null;
      if (!id) {
        const made = await postWorkspace({
          action: "create",
          source: restoreBody(project),
          memory: memoryOf(project),
        });
        if (!made.ok) {
          setPrepareNote(String(made.data.message ?? "The preview could not start."));
          return;
        }
        const ws = made.data.workspace as WorkspaceView;
        preparing.current = `${project.id}:${ws.id}`;
        useProjects.getState().update(project.id, {
          workspaceId: ws.id,
          workspaceTurns: ws.turns,
          source: project.source ?? ws.source,
        });
        id = ws.id;
      }
      const started = await postWorkspace({ action: "preview", id });
      if (started.ok && started.data.workspace) {
        if (useProjects.getState().activeId === project.id) {
          setView(started.data.workspace as WorkspaceView);
        }
      } else {
        setPrepareNote(String(started.data.message ?? "The preview could not start."));
      }
    })();
    // restoreBody is a plain helper recreated each render; project covers it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, dist, running, sending, localPlan.kind, user, view]);

  /** The active project's workspace, started from its files if it has none yet. */
  const ensureWorkspace = async (): Promise<string | null> => {
    const current = useProjects.getState().active();
    if (!current) return null;
    if (current.workspaceId) return current.workspaceId;
    const made = await postWorkspace({
      action: "create",
      source: restoreBody(current),
      memory: memoryOf(current),
    });
    if (!made.ok) {
      toast.error(String(made.data.message ?? "Could not start a workspace."));
      return null;
    }
    const ws = made.data.workspace as WorkspaceView;
    useProjects.getState().save({ workspaceId: ws.id, workspaceTurns: ws.turns });
    return ws.id;
  };

  const remix = () => {
    if (!project) return;
    const id = useProjects.getState().remix(project.id, user ?? null);
    const made = id ? useProjects.getState().projects.find((p) => p.id === id) : null;
    if (made) toast.success(`Remixed into "${made.name}". The original is untouched.`);
  };

  const send = useCallback(
    async (
      override?: string,
      modeOverride?: AgentMode,
      queued?: QueuedMessage,
    ): Promise<boolean> => {
      const typed = override === undefined && !queued;
      const pics = queued ? queued.pictures : typed ? pictures : [];
      const prompt =
        (queued?.text ?? override ?? input).trim() ||
        (pics.length ? "Here is what I attached." : "");
      if (!prompt) return false;
      // While the agent works, a message goes to the runner, which runs it
      // when the turn before ends, with this tab open or not. Only while a
      // send is still on its way does it wait here, in this project's queue.
      const activeProject = useProjects.getState().projects.find((p) => p.id === activeId);
      const toRunner = running && !sending && !!activeProject?.workspaceId;
      if ((sending || running) && !toRunner) {
        if (typed) {
          setQueue((q) => [...q, { projectId: activeId, text: prompt, pictures: pics }]);
          setInput("");
          setPictures([]);
        }
        return false;
      }
      if (!user) {
        setSheet("auth");
        return false;
      }
      if (isPremiumModel(model) && access && !access.premium) {
        goTo("/credits");
        return false;
      }
      const turnMode = modeOverride ?? mode;
      const turn = {
        model,
        mode: turnMode,
        ...(pics.length ? { images: pics.map((p) => p.full) } : {}),
      };
      setSending(true);
      setHandoffs([]);
      stickToBottom.current = true;
      try {
        const store = useProjects.getState();
        // Everything below writes to the project this message was sent from,
        // by its id: the person may open another project before it returns.
        let pid = store.activeId;
        if (!pid) {
          pid = store.create(nameFromPrompt(prompt) || "Untitled project", user);
          store.update(pid, {
            source:
              starter.kind === "github"
                ? { kind: "github", repo: starter.repo }
                : starter.kind === "files"
                  ? { kind: "files" }
                  : { kind: "blank" },
            ...(starter.kind === "files" ? { files: starter.files } : {}),
          });
        }
        const projectId = pid;
        const now = () => useProjects.getState().projects.find((p) => p.id === projectId);
        const first = now();
        if (!first) return false;
        if (toRunner && first.workspaceId) {
          // Waits on the runner; it joins the conversation when it starts.
          const queued = await postWorkspace({
            action: "message",
            id: first.workspaceId,
            prompt,
            ...turn,
          });
          if (!queued.ok) {
            toast.error(String(queued.data.message ?? "That message could not be queued."));
            return false;
          }
          const w = queued.data.workspace as WorkspaceView;
          const item = [...(w.queue ?? [])].reverse().find((q) => q.prompt === prompt);
          if (item) {
            queuedMeta.current.set(item.id, {
              plan: turnMode === "plan",
              thumbs: pics.map((p) => p.thumb),
            });
          }
          if (typed) {
            setInput("");
            setPictures([]);
          }
          if (useProjects.getState().activeId === projectId) setView(w);
          return true;
        }
        store.update(projectId, {
          turns: [
            ...first.turns,
            {
              role: "user",
              text: prompt,
              ...(turnMode === "plan" ? { plan: true } : {}),
              ...(pics.length ? { images: pics.map((p) => p.thumb) } : {}),
            },
          ],
        });
        if (typed) {
          setInput("");
          setPictures([]);
        }

        const post = (p: AppProject) =>
          p.workspaceId
            ? postWorkspace({ action: "message", id: p.workspaceId, prompt, ...turn })
            : postWorkspace({
                action: "create",
                source: restoreBody(p),
                memory: memoryOf(p),
                prompt,
                ...turn,
              });
        let result = await post(first);
        // The workspace is gone (swept after weeks idle). The files are kept
        // here, so the conversation carries on in a fresh one made from them.
        if (!result.ok && first.workspaceId && result.status === 404) {
          store.update(projectId, { workspaceId: null, workspaceTurns: 0 });
          const fresh = now();
          if (fresh) result = await post({ ...fresh, workspaceId: null });
        }

        if (!result.ok && result.data.reason === "upgrade_required") {
          toast.error(String(result.data.message));
          goTo("/credits");
        }
        const latest = now();
        if (!latest) return false;
        if (!result.ok) {
          store.update(projectId, {
            turns: [
              ...latest.turns,
              {
                role: "assistant",
                text: String(result.data.message ?? "That could not start."),
                failed: true,
              },
            ],
          });
          return false;
        }
        const workspace = result.data.workspace as WorkspaceView;
        const fresh = latest.workspaceId !== workspace.id;
        store.update(projectId, {
          workspaceId: workspace.id,
          ...(fresh ? { workspaceTurns: Math.max(0, workspace.turns) } : {}),
          source:
            latest.source?.kind === "github" && !latest.source.ref
              ? { kind: "github", repo: workspace.source.repo, ref: workspace.source.ref }
              : (latest.source ?? workspace.source),
        });
        if (useProjects.getState().activeId === projectId) {
          setView(workspace);
          setStarter({ kind: "blank" });
        }
        return true;
      } finally {
        setSending(false);
      }
    },
    // restoreBody is a plain helper recreated each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, sending, running, user, starter, model, mode, access, pictures, activeId],
  );

  const stop = async () => {
    if (!view) return;
    await postWorkspace({ action: "cancel", id: view.id });
  };

  const rebuildPreview = async () => {
    if (!view) return;
    const result = await postWorkspace({ action: "preview", id: view.id });
    if (result.ok && result.data.workspace) setView(result.data.workspace as WorkspaceView);
    else toast.error(String(result.data.message ?? "The preview could not start."));
  };

  const newProject = () => {
    useProjects.setState({ activeId: null });
    setStarter({ kind: "blank" });
    setRepoInput("");
    setInput("");
    setDist(null);
    setAssets({});
    setTab("preview");
  };

  /** What would go live: the built output, or the app's own folder. */
  const publishSource = useMemo(
    () => dist ?? (localPlan.kind === "static" ? filesUnder(files, localPlan.dir) : null),
    [dist, files, localPlan],
  );

  // Publish opens the publish page: DevStation hosting (<name>.<apps domain>,
  // with a domain of one's own), or the agent deploying to the person's own
  // hosting (deployToOwnHosting, "Ask the agent" there).
  const openPublish = (slug?: string, auto = false) => {
    if (!project) return;
    goTo(publishPath(project.id, slug, auto));
  };
  useEffect(() => {
    if (!autoPublish) return;
    setAutoPublish(null);
    goTo(publishPath(autoPublish.projectId, autoPublish.slug, true));
  }, [autoPublish, goTo]);

  // The person's own hosting, connected in Connected accounts: the agent
  // builds, deploys with that account, checks the live address with a
  // screenshot and reports it.
  const deployToOwnHosting = async () => {
    if (!project) return;
    if (!user) return toast.error("Sign in with your email to publish.");
    const { connected } = await fetchConnectors();
    const host = connected.find(
      (c) => (c.provider === "vercel" || c.provider === "netlify") && !c.needsReconnect,
    );
    if (!host) {
      toast.message("Connect Vercel or Netlify, then press Publish again.");
      goTo("/connections");
      return;
    }
    void send(
      `Publish this app to my ${providerName(host.provider)} account: build it, deploy it to production, open the live address with the screenshot tool to check it loads correctly, and tell me the address.`,
    );
  };

  // Pushing and pull requests use GitHub as connected in Connected accounts.
  const ensureGithub = async (): Promise<boolean> => {
    const connectors = await fetchConnectors();
    const github = connectors.connected.find((c) => c.provider === "github");
    if (github && !github.needsReconnect) return true;
    toast.message(
      github
        ? "GitHub needs connecting again."
        : "Connect GitHub first, then push or open a pull request.",
    );
    goTo("/connections");
    return false;
  };

  const openDialog = async (which: "push" | "pr") => {
    if (await ensureGithub()) setDialog(which);
  };

  const showFile = (path: string) => {
    setOpenFile(path);
    setTab("code");
    setPane("code");
  };

  /** "Fix with agent" on a preview error: send it straight away when the agent
   *  is free, otherwise leave it in the box to send next. */
  const fixError = (message: string) => {
    if (running || sending) {
      setInput(message);
      toast.message("The agent is busy. The error is in the message box, ready to send.");
      return;
    }
    void send(message);
  };

  const signInNotice = !user ? (
    <button
      onClick={() => setSheet("auth")}
      className="flex items-center gap-1.5 text-left text-[12px] text-muted-foreground hover:text-foreground"
    >
      <LogIn className="h-3.5 w-3.5 shrink-0 text-primary" /> Sign in with your email to start
      building. It is free.
    </button>
  ) : null;

  const openProject = (id: string) => {
    useProjects.getState().open(id);
    setPane("chat");
  };
  // A finished app from the Templates tab: it becomes your own project and
  // opens straight on its preview, ready for the agent to build on.
  const openTemplate = (t: AppTemplate) => {
    const store = useProjects.getState();
    store.create(t.name, user);
    store.save({ source: { kind: "files" }, files: templateFiles(t) });
    setTab("preview");
    setPane("preview");
    toast.success(`${t.name} is now your project. Ask the agent to change anything.`);
  };
  // One the community built, picked by an admin: its files and build are
  // fetched, then it opens the same way.
  const openCommunityTemplate = async (t: CommunityTemplate) => {
    const loading = toast.loading(`Opening ${t.name}…`);
    const snap = await templateSnapshot(t);
    toast.dismiss(loading);
    if (!snap || (!Object.keys(snap.files).length && !snap.dist)) {
      toast.error(`${t.name} could not be opened just now. Try again in a moment.`);
      return;
    }
    const store = useProjects.getState();
    store.create(t.name, user);
    store.save({ source: { kind: "files" }, files: snap.files, dist: snap.dist });
    setTab("preview");
    setPane("preview");
    toast.success(`${t.name} is now your project. Ask the agent to change anything.`);
  };
  const deleteProject = (id: string) => {
    const name = projects.find((p) => p.id === id)?.name;
    useProjects.getState().remove(id);
    toast.success(`Deleted ${name ?? "the project"}.`);
  };
  const remixProject = (id: string) => {
    const made = useProjects.getState().remix(id, user ?? null);
    const copy = made ? useProjects.getState().projects.find((p) => p.id === made) : null;
    if (copy) toast.success(`Remixed into "${copy.name}". The original is untouched.`);
  };
  // Updates worth a dot are other builders' work on shared projects, not
  // what this person just did themselves.
  const latestUpdate = projects
    .filter((p) => p.shared || p.role === "builder")
    .reduce((m, p) => Math.max(m, p.updatedAt), 0);
  const newsDot = latestUpdate > newsSeen;
  const openNews = () => {
    goTo("/updates");
    setNewsSeen(Date.now());
    setPreference(NEWS_SEEN_KEY, String(Date.now()));
  };

  // Everything that floats over the page: the drawer and the sheets.
  const overlays = (
    <>
      {sheet === "drawer" && (
        <AppDrawer
          projects={projects}
          activeId={activeId}
          onOpen={openProject}
          onNew={newProject}
          onTemplates={() => {
            newProject();
            setHomeTab("templates");
          }}
          onAccount={() => goTo("/account")}
          onNews={openNews}
          newsDot={newsDot}
          onSignIn={() => setSheet("auth")}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "auth" && (
        // Signing in may already have opened the welcome sheet: leave it open.
        <AuthSheet onClose={() => setSheet((s) => (s === "auth" ? null : s))} />
      )}
      {sheet === "welcome" && <WelcomeSheet onClose={() => setSheet(null)} />}
      {sheet === "name" && <WelcomeSheet only="name" onClose={() => setSheet(null)} />}
      {sheet === "model" && (
        <ModelSheet
          value={model}
          onChange={setModel}
          onClose={() => setSheet(null)}
          unlocked={!!access?.premium}
          onUpgrade={() => goTo("/credits")}
          availability={access?.models}
        />
      )}
      {sheet === "mode" && (
        <ModeSheet value={mode} onChange={setMode} onClose={() => setSheet(null)} />
      )}
    </>
  );

  // Pictures picked from the "+" menu (they can also be pasted into the box).
  const picturePicker = (
    <input
      ref={pictureInput}
      type="file"
      accept="image/*"
      multiple
      hidden
      onChange={(e) => {
        const picked = imagesFrom(e.target.files);
        if (picked.length) void addPictures(picked);
        e.target.value = "";
      }}
    />
  );
  const pictureItem = (close: () => void) => (
    <MenuItem
      icon={ImagePlus}
      disabled={pictures.length >= MAX_ATTACHMENTS}
      onClick={() => {
        close();
        pictureInput.current?.click();
      }}
    >
      Add pictures
    </MenuItem>
  );

  // The sidebar on a wide screen: projects as threads, and the rest of the app.
  const sidebar = (fold: () => void) => (
    <AgentSidebar
      activeId={activeId}
      onOpen={openProject}
      onNew={newProject}
      onTemplates={() => {
        newProject();
        setHomeTab("templates");
      }}
      onNews={openNews}
      newsDot={newsDot}
      onSignIn={() => setSheet("auth")}
      onFold={fold}
    />
  );

  // ---------------------------------------------------------------- landing

  if (!project) {
    const startIcon =
      starter.kind === "github" ? Github : starter.kind === "files" ? FolderUp : Box;
    return (
      <AgentFrame sidebar={sidebar}>
        {(menu) => (
          <div className="h-full min-h-0">
            {picturePicker}
            <input
              ref={folderInput}
              type="file"
              multiple
              className="hidden"
              // @ts-expect-error -- non-standard, supported by every current browser
              webkitdirectory=""
              onChange={async (e) => {
                if (!e.target.files?.length) return;
                const read = await readUploads(e.target.files);
                e.target.value = "";
                const count = Object.keys(read.files).length;
                if (count === 0) return toast.error("None of those files could be read as text.");
                setStarter({ kind: "files", files: read.files, label: `${count} files` });
                toast.success(
                  `${count} files ready${read.skipped ? `, ${read.skipped} left out` : ""}.`,
                );
              }}
            />
            <Landing
              projects={projects}
              tab={homeTab}
              onTab={setHomeTab}
              onOpen={openProject}
              onRemix={remixProject}
              onDelete={deleteProject}
              onTemplate={openTemplate}
              onCommunityTemplate={(t) => void openCommunityTemplate(t)}
              onMenu={() => menu.open(() => setSheet("drawer"))}
              sidebarShown={menu.visible}
              onSuggest={(prompt) => setInput(prompt)}
              onNews={openNews}
              onAccount={() => goTo("/account")}
              onSignIn={() => setSheet("auth")}
              newsDot={newsDot}
              composer={
                <Composer
                  variant="hero"
                  autoFocus
                  value={input}
                  onChange={setInput}
                  onSend={() => void send()}
                  sending={sending}
                  canSend={!(starter.kind === "github" && !repoInput.trim())}
                  placeholder="Describe the app you want to build…"
                  trailing={<ModeButton value={mode} onClick={() => setSheet("mode")} />}
                  notice={signInNotice}
                  attachments={pictures.map((p) => p.thumb)}
                  onAttach={(files) => void addPictures(files)}
                  onRemoveAttachment={(i) => setPictures((p) => p.filter((_, j) => j !== i))}
                  tools={
                    <>
                      <Dropdown
                        label="Start from"
                        triggerClassName="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                        trigger={() => <Plus className="h-4 w-4" />}
                      >
                        {(close) => (
                          <>
                            <MenuLabel>Add</MenuLabel>
                            {pictureItem(close)}
                            <MenuLabel>Start from</MenuLabel>
                            <MenuItem
                              icon={Box}
                              onClick={() => {
                                close();
                                setStarter({ kind: "blank" });
                              }}
                            >
                              Nothing: a blank workspace
                            </MenuItem>
                            <MenuItem
                              icon={Github}
                              onClick={() => {
                                close();
                                setStarter({ kind: "github", repo: repoInput });
                              }}
                            >
                              A GitHub repository
                            </MenuItem>
                            <MenuItem
                              icon={FolderUp}
                              onClick={() => {
                                close();
                                folderInput.current?.click();
                              }}
                            >
                              A folder on this computer
                            </MenuItem>
                          </>
                        )}
                      </Dropdown>
                      <ModelButton
                        value={model}
                        auto={access?.models?.auto}
                        onClick={() => setSheet("model")}
                      />
                      {starter.kind !== "blank" && (
                        <ToolChip
                          icon={startIcon}
                          active
                          onClick={() => setStarter({ kind: "blank" })}
                          title="Start blank instead"
                        >
                          {starter.kind === "github" ? "Repository" : starter.label}
                          <X className="h-3.5 w-3.5 opacity-70" />
                        </ToolChip>
                      )}
                    </>
                  }
                />
              }
              below={
                starter.kind === "github" ? (
                  <div className="rounded-2xl border border-border bg-surface p-3">
                    <input
                      autoFocus
                      value={repoInput}
                      onChange={(e) => {
                        setRepoInput(e.target.value);
                        setStarter({ kind: "github", repo: e.target.value });
                      }}
                      placeholder="owner/name or https://github.com/owner/name"
                      className="w-full rounded-[10px] border border-border bg-background px-3 py-2 font-mono text-[12.5px] text-foreground placeholder:text-meta focus:border-foreground/40 focus:outline-none"
                    />
                    <p className="mt-2 text-[11.5px] text-meta">
                      Public repositories need no sign-in. For a private one, connect GitHub from
                      Push first.
                    </p>
                  </div>
                ) : starter.kind === "files" ? (
                  <p className="px-2 text-[12px] text-meta">
                    {starter.label} will be copied into the workspace.
                  </p>
                ) : null
              }
              footer={
                <a
                  href={docsHref("/docs/cli/install")}
                  className="inline-flex items-center gap-1.5 text-[12px] text-meta hover:text-muted-foreground"
                >
                  <Terminal className="h-3.5 w-3.5" /> The same agent runs in your terminal
                </a>
              }
            />
            {overlays}
          </div>
        )}
      </AgentFrame>
    );
  }

  // -------------------------------------------------------------- workspace

  const liveReply = running ? (view?.reply ?? "") : "";
  const empty = turns.length === 0 && !sending;
  const hasFiles = Object.keys(files).length > 0;
  const source = sourceFor(project);
  const lastUser = [...turns].reverse().find((t) => t.role === "user");
  // The agent's closing suggestions on its latest reply, as buttons.
  const lastTurn = turns[turns.length - 1];
  const nextSteps =
    lastTurn?.role === "assistant" && !lastTurn.failed
      ? splitSuggestions(lastTurn.text).suggestions
      : [];
  // This project's queued messages.
  const waiting: { key: string; text: string; pictures: number; remove: () => void }[] = [
    ...(view?.queue ?? []).map((q) => ({
      key: q.id,
      text: q.prompt,
      pictures: queuedMeta.current.get(q.id)?.thumbs?.length ?? 0,
      remove: () => {
        void postWorkspace({ action: "unqueue", id: view!.id, queueId: q.id }).then((r) => {
          if (r.ok && r.data.workspace) setView(r.data.workspace as WorkspaceView);
        });
      },
    })),
    ...queue
      .filter((q) => q.projectId === activeId)
      .map((q, i) => ({
        key: `local-${i}`,
        text: q.text,
        pictures: q.pictures.length,
        remove: () => setQueue((all) => all.filter((item) => item !== q)),
      })),
  ];
  // A decision the agent is waiting on, until it is answered or hidden.
  const asking =
    lastTurn?.role === "assistant" && lastTurn.question && !lastTurn.questionDismissed
      ? lastTurn.question
      : null;
  // Hidden on the turn itself, so it stays hidden after a refresh and never
  // hides another project's question.
  const dismissQuestion = () => {
    if (!project || !lastTurn) return;
    useProjects.getState().update(project.id, {
      turns: [...turns.slice(0, -1), { ...lastTurn, questionDismissed: true }],
    });
  };

  const chat = (
    <ShotSource.Provider value={workspaceId}>
      <div className="flex h-full min-h-0 flex-col bg-background">
        {!mobile && (
          // The agent panel's head: which
          // conversation this is (each project is one), and a new one.
          <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-2.5">
            <Dropdown
              label="Switch project"
              className="max-h-[60vh] w-[min(18rem,80vw)] overflow-y-auto"
              triggerClassName="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-surface px-3 text-left text-[13px] text-foreground transition hover:bg-surface-2"
              trigger={() => (
                <>
                  <span className="min-w-0 flex-1 truncate">{project.name}</span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>Projects</MenuLabel>
                  {[...projects]
                    .sort((a, b) => b.updatedAt - a.updatedAt)
                    .slice(0, 12)
                    .map((p) => (
                      <MenuItem
                        key={p.id}
                        hint={p.id === project.id ? "open" : p.liveUrl ? "live" : undefined}
                        onClick={() => {
                          close();
                          if (p.id !== project.id) openProject(p.id);
                        }}
                      >
                        {p.name}
                      </MenuItem>
                    ))}
                </>
              )}
            </Dropdown>
            <button
              type="button"
              onClick={newProject}
              title="New project"
              aria-label="New project"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-surface text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        )}
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto max-w-2xl space-y-6 px-4 pb-6 pt-5 sm:px-5">
            {empty && (
              <div className="space-y-4">
                <div className="text-[16px] leading-[1.7] text-foreground">
                  {hasFiles
                    ? `Hi! I have the ${Object.keys(files).length} files of ${project.name} open. Ask me for a change, a fix or a test, and I will work on them in a sandbox.`
                    : `Hi! Tell me what to build for ${project.name} and I will start.`}
                </div>
                {hasFiles && (
                  <div className="flex flex-wrap gap-2">
                    {FIRST_ASKS.map((a) => (
                      <button
                        key={a.label}
                        onClick={() => void send(a.prompt)}
                        disabled={!user}
                        className="inline-flex items-center gap-2 rounded-full border border-border px-3.5 py-2 text-[13px] text-foreground/85 transition hover:border-primary/40 hover:text-foreground disabled:opacity-50"
                      >
                        <a.icon className="h-4 w-4 text-primary" /> {a.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {turns.map((t, i) =>
              t.role === "user" ? (
                <UserMessage
                  key={i}
                  text={t.text}
                  plan={t.plan}
                  images={t.images}
                  onAskAgain={
                    t === lastUser && !running && !sending ? () => void send(t.text) : undefined
                  }
                />
              ) : (
                <AssistantMessage
                  key={i}
                  turn={t}
                  onOpenFile={showFile}
                  onBuildPlan={
                    t.plan && !t.failed && i === turns.length - 1 && !running && !sending
                      ? () => void send("The plan looks good. Build it.", "build")
                      : undefined
                  }
                />
              ),
            )}

            {(running || sending) && (
              <LiveTurn
                events={running ? (view?.events ?? []) : []}
                reply={liveReply}
                status={running ? (view?.status ?? "") : "Starting the workspace"}
                thinking={running ? view?.thinking : undefined}
                startedAt={
                  running && view?.turnStartedAt
                    ? view.turnStartedAt + clockSkew.current
                    : undefined
                }
                jobs={running ? view?.jobs : undefined}
              />
            )}

            {!running && handoffs.length > 0 && (
              <div className="space-y-2">
                {handoffs.map((h, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-3 rounded-[22px] border border-primary/30 bg-primary/5 px-4 py-3"
                  >
                    {h.tool === "publish_app" ? (
                      <Rocket className="h-4 w-4 shrink-0 text-primary" />
                    ) : h.tool === "push_to_github" ? (
                      <Github className="h-4 w-4 shrink-0 text-primary" />
                    ) : (
                      <GitPullRequest className="h-4 w-4 shrink-0 text-primary" />
                    )}
                    <span className="flex-1 text-[13.5px] text-foreground">
                      {h.tool === "push_to_github"
                        ? "The agent suggests pushing this to GitHub."
                        : h.tool === "publish_app"
                          ? "The agent suggests publishing this app."
                          : "The agent proposes a pull request."}
                    </span>
                    <button
                      onClick={() =>
                        h.tool === "publish_app"
                          ? openPublish(String(h.args.slug ?? ""))
                          : void openDialog(h.tool === "push_to_github" ? "push" : "pr")
                      }
                      className="rounded-lg bg-primary px-3.5 py-1.5 text-[12.5px] font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      {h.tool === "publish_app"
                        ? "Publish"
                        : h.tool === "push_to_github"
                          ? "Push"
                          : "Review"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div data-dock className="mx-auto w-full max-w-2xl px-3 pb-3 sm:px-5">
          {!running && !sending && asking && (
            <QuestionPanel
              question={asking}
              onAnswer={(answer) => void send(answer)}
              onOwn={() => {
                dismissQuestion();
                document.querySelector<HTMLTextAreaElement>("[data-dock] textarea")?.focus();
              }}
              onDismiss={dismissQuestion}
            />
          )}
          {!running && !sending && !asking && nextSteps.length > 0 && (
            <div className="mb-2 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
              <Lightbulb className="mt-1.5 h-3.5 w-3.5 shrink-0 text-meta" />
              {nextSteps.map((sgt) => (
                <button
                  key={sgt}
                  onClick={() => setInput(sgt)}
                  className="shrink-0 rounded-full border border-border bg-surface px-3 py-1.5 text-[12.5px] text-foreground/90 transition hover:border-primary/50"
                >
                  {sgt}
                </button>
              ))}
            </div>
          )}
          {waiting.length > 0 && (
            <div className="mb-2 space-y-1 px-1">
              {waiting.map((q, i) => (
                <div
                  key={q.key}
                  className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1.5"
                >
                  <Clock3 className="h-3.5 w-3.5 shrink-0 text-meta" />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground/90">
                    {q.pictures > 0 && `${q.pictures} picture(s) · `}
                    {q.text}
                  </span>
                  <span className="shrink-0 text-[11px] text-meta">
                    {i === 0 ? "Next" : `#${i + 1}`}
                  </span>
                  <button
                    onClick={q.remove}
                    aria-label="Remove from the queue"
                    className="text-meta hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {mobile && (
            <div className="mb-2 flex justify-end px-1">
              <PreviewButton onClick={() => setPane("preview")} building={!!building} />
            </div>
          )}
          <Composer
            value={input}
            onChange={setInput}
            onSend={() => void send()}
            onStop={() => void stop()}
            running={running}
            sending={sending}
            placeholder={running ? "Next message…" : "Message"}
            notice={signInNotice}
            attachments={pictures.map((p) => p.thumb)}
            onAttach={(files) => void addPictures(files)}
            onRemoveAttachment={(i) => setPictures((p) => p.filter((_, j) => j !== i))}
            tools={
              <>
                <ModeButton compact value={mode} onClick={() => setSheet("mode")} />
                <ModelButton
                  compact
                  value={model}
                  auto={access?.models?.auto}
                  onClick={() => setSheet("model")}
                />
              </>
            }
            plus={
              <Dropdown
                label="Quick asks"
                up
                triggerClassName="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                trigger={() => <Plus className="h-4 w-4" />}
              >
                {(close) => (
                  <>
                    <MenuLabel>Add</MenuLabel>
                    {pictureItem(close)}
                    <MenuLabel>Ask the agent to</MenuLabel>
                    {FIRST_ASKS.map((a) => (
                      <MenuItem
                        key={a.label}
                        icon={a.icon}
                        disabled={running || sending || !user}
                        onClick={() => {
                          close();
                          void send(a.prompt);
                        }}
                      >
                        {a.label}
                      </MenuItem>
                    ))}
                    <MenuItem
                      icon={Hammer}
                      disabled={!view || running || !!building}
                      onClick={() => {
                        close();
                        void rebuildPreview();
                      }}
                    >
                      Rebuild the preview
                    </MenuItem>
                  </>
                )}
              </Dropdown>
            }
          />
        </div>
      </div>
    </ShotSource.Provider>
  );

  const previewFiles = dist ?? (localPlan.kind === "static" ? files : null);
  // A line under the address bar only when there is something to say.
  const previewStatus =
    view && (building || view.preview.phase === "error") ? (
      building ? (
        <span className="flex items-center gap-1.5">
          <LoaderCircle className="h-3 w-3 animate-spin" /> Installing and building the preview…
        </span>
      ) : (
        <>
          <span className="flex min-w-0 items-center gap-1.5 text-warning">
            <TriangleAlert className="h-3 w-3 shrink-0" />
            <span className="truncate">
              The preview build failed{view.preview.message ? `: ${view.preview.message}` : ""}
            </span>
          </span>
          {view.preview.message && (
            <button
              onClick={() =>
                fixError(
                  `The preview build failed with this message. Find the cause and fix it:\n\n${view.preview.message}`,
                )
              }
              className="ml-auto shrink-0 text-primary hover:underline"
            >
              Fix with agent
            </button>
          )}
        </>
      )
    ) : running && previewFiles ? (
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" /> Live: updating as the
        agent works
      </span>
    ) : null;

  const previewActions = view ? (
    <button
      onClick={() => void rebuildPreview()}
      disabled={running || !!building}
      title="Install and build the preview again"
      className="rounded-md p-1.5 text-muted-foreground transition hover:bg-surface-2 hover:text-foreground disabled:opacity-40"
    >
      <Hammer className="h-3.5 w-3.5" />
    </button>
  ) : null;

  const turnMs =
    running && view?.turnStartedAt
      ? Math.max(0, Date.now() - (view.turnStartedAt + clockSkew.current))
      : 0;
  const previewEmpty =
    (running || building) && view ? (
      <BuildStage
        title={project?.name ?? "your app"}
        detail={
          running
            ? liveStatus(view.status, view.thinking, turnMs)
            : "Installing and building the preview…"
        }
        phases={buildPhases(view.events ?? [], { running, building: !!building })}
        elapsed={running && view.turnStartedAt ? elapsed(turnMs) : undefined}
      />
    ) : (
      <div className="max-w-sm text-center">
        {building || (localPlan.kind === "build" && !prepareNote && user) || running ? (
          <LoaderCircle className="mx-auto h-6 w-6 animate-spin text-meta" />
        ) : (
          <Eye className="mx-auto h-6 w-6 text-meta" />
        )}
        <p className="mt-3 whitespace-pre-wrap text-[12.5px] leading-5 text-muted-foreground">
          {prepareNote ??
            (running ? "The preview appears when the agent finishes this turn." : null) ??
            (localPlan.kind === "build" && !view?.preview.message
              ? "Building the preview from this app's files…"
              : null) ??
            view?.preview.message ??
            "Anything with a web page shows up here after the agent builds it. Contracts, APIs and scripts live in Code."}
        </p>
      </div>
    );

  const workbench = (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* The preview stays mounted while you read code, so the app in it
          keeps its state when you switch back. */}
      <div className={cn("min-h-0 flex-1", shownTab !== "preview" && "hidden")}>
        <PreviewPane
          files={previewFiles}
          dir={dist ? "" : localPlan.kind === "static" ? localPlan.dir : ""}
          assets={dist ? assets : undefined}
          liveUrl={project.liveUrl}
          status={previewStatus}
          empty={previewEmpty}
          onFix={fixError}
          actions={previewActions}
        />
      </div>
      {(shownTab === "activity" || shownTab === "code") && (
        // Activity and the code, as two tabs of one page. A larger screen
        // switches them from the top bar.
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className={cn(
              "flex shrink-0 gap-1 border-b border-border px-3 py-2",
              !mobile && "hidden",
            )}
          >
            {(["activity", "code"] as const).map((v) => (
              <button
                key={v}
                onClick={() => {
                  setTab(v);
                  setPane(v);
                }}
                aria-pressed={shownTab === v}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[13px] transition",
                  shownTab === v
                    ? "bg-surface-2 font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {v === "activity" ? "Activity" : `Code · ${Object.keys(files).length}`}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1">
            {shownTab === "code" ? (
              <CodePane
                files={files}
                changed={
                  view?.changed ??
                  [...turns].reverse().find((t) => t.role === "assistant")?.changed ??
                  []
                }
                openFile={openFile}
                onOpenFile={setOpenFile}
              />
            ) : (
              <ActivityPane
                events={view?.events ?? []}
                running={running}
                steps={view?.steps ?? 0}
                costUsd={view?.costUsd ?? 0}
                turns={view?.turns ?? 0}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );

  const projectSheet = sheet === "more" && (
    <ProjectSheet
      project={project}
      fileCount={Object.keys(files).length}
      running={running}
      canPublish={!!publishSource && hasFiles}
      hasRepo={!!source.repo}
      canPullRequest={!!(view ?? project.workspaceId)}
      onShare={() => (user ? setDialog("builders") : setSheet("auth"))}
      onPush={() => void openDialog("push")}
      onPullRequest={() => void openDialog("pr")}
      onPublish={() => openPublish()}
      onDownload={() => void downloadZip(files, `${slugOf(project.name)}.zip`)}
      onRemix={remix}
      onRename={() => setRenaming(project.name)}
      onDelete={() => deleteProject(project.id)}
      onClose={() => setSheet(null)}
    />
  );

  const dialogs = (
    <>
      {overlays}
      {projectSheet}
      {renaming !== null && (
        <Modal title="Rename project" icon={Pencil} onClose={() => setRenaming(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (renaming.trim())
                useProjects.getState().rename(project.id, renaming.trim().slice(0, 80));
              setRenaming(null);
            }}
            className="space-y-3"
          >
            <input
              autoFocus
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              className={`${inputClass} rounded-xl px-3 py-2.5 text-[14.5px]`}
            />
            <button
              type="submit"
              disabled={!renaming.trim()}
              className={`${primaryButton} w-full rounded-full py-2.5`}
            >
              Save
            </button>
          </form>
        </Modal>
      )}
      {dialog === "builders" && (
        <BuildersDialog
          project={project}
          ensureWorkspace={ensureWorkspace}
          onClose={() => setDialog(null)}
        />
      )}
      {(dialog === "push" || dialog === "pr") && (
        <GithubDialog
          kind={dialog}
          project={project}
          workspaceId={view?.id ?? project.workspaceId ?? null}
          defaultTitle={lastUser?.text.slice(0, 70) ?? ""}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );

  const header = (menu?: { visible: boolean; open: (drawer: () => void) => void }) => (
    <TopBar
      project={project}
      mobile={mobile}
      view={tab}
      onView={setTab}
      fileCount={Object.keys(files).length}
      running={running}
      building={!!building}
      shared={shared}
      canPublish={!!publishSource && hasFiles}
      chatOpen={chatOpen}
      onToggleChat={() => setChatOpen((v) => !v)}
      onMenu={() => (menu ? menu.open(() => setSheet("drawer")) : setSheet("drawer"))}
      sidebarShown={menu?.visible ?? false}
      onMore={() => setSheet("more")}
      onShare={() => (user ? setDialog("builders") : setSheet("auth"))}
      onPublish={() => openPublish()}
    />
  );

  // A phone shows one thing at a time and switches with the tab bar at the
  // bottom, as Muse does. The preview stays mounted underneath, so switching
  // to the chat and back does not restart the app in it.
  if (mobile) {
    return (
      // Pinned to the screen: the page itself never scrolls, only the chat
      // inside it, so the header cannot be carried off the top.
      <div className="fixed inset-0 flex flex-col overscroll-none">
        {/* The preview has the whole screen; a slim bar leads back. */}
        {pane === "preview" ? (
          <BackToChatButton onClick={() => setPane("chat")} title={project.name} />
        ) : (
          header()
        )}
        <div className={cn("min-h-0 flex-1", pane !== "chat" && "hidden")}>{chat}</div>
        <div className={cn("min-h-0 flex-1", pane === "chat" && "hidden")}>{workbench}</div>
        {pane !== "preview" && (
          <TabBar
            pane={pane === "code" ? "activity" : pane}
            onPane={setPane}
            onMore={() => setSheet("more")}
            running={running}
          />
        )}
        {dialogs}
        {picturePicker}
        <FeedbackPopup projects={projects} current={project} mobile />
      </div>
    );
  }

  return (
    <AgentFrame sidebar={sidebar}>
      {(menu) => (
        <div className="flex h-full min-h-0 flex-col">
          {header(menu)}
          <SplitLayout
            className="min-h-0 flex-1"
            chat={chat}
            preview={
              // The canvas: the app being built sits as a card on a lighter
              // surface beside the agent.
              <div className="flex h-full min-h-0 flex-col bg-surface p-3">
                <div className="min-h-0 flex-1 overflow-hidden rounded-2xl border border-border bg-background shadow-[0_8px_30px_-12px_rgb(0_0_0/0.5)]">
                  {workbench}
                </div>
              </div>
            }
            chatCollapsed={!chatOpen}
            chatSide="left"
          />
          {dialogs}
          {picturePicker}
          <FeedbackPopup projects={projects} current={project} />
        </div>
      )}
    </AgentFrame>
  );
}
