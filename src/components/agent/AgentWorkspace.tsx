import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { usePrivyUi } from "@/components/account/privy-loader";
import { ArrowUp, ChevronRight, Loader2, Plus } from "lucide-react";
import { browserAccount } from "@/lib/account/browser";
import { PreviewFrame } from "@/components/appbuilder/PreviewFrame";
import { DeploymentPanel } from "./DeploymentPanel";
import { ProjectImport } from "./ProjectImport";
import { TemplatePicker } from "./TemplatePicker";
import { friendlyError } from "@/lib/errors/friendly";
import type { TaskPlan } from "@/lib/agent/intent";

type Project = { id: string; title: string; kind: string; github_repo: string | null; updated_at: string };
type Conversation = { id: string; project_id: string | null; title: string; updated_at: string };
type Deployment = { id: string; chain_id: number | null; contract_address: string | null; created_at: string };
type Message = { id: string; role: string; content: string };
type Session = {
  id: string; conversationId: string; projectId: string | null;
  status: string; plan: TaskPlan; reply: string; progress: string; error: string | null;
  events: Array<{ kind: string; message: string; tool?: string }>;
  preview: { phase: string } | null;
};

const IDEAS = [
  "Build an app", "Create a smart contract", "Deploy a contract", "Import a project",
  "Fix an issue", "Explore QIE", "Start from a template",
];

export function AgentWorkspace({ projectId: initialProjectId }: { projectId?: string }) {
  const PasskeyNudge = usePrivyUi()?.PasskeyNudge;
  const [account, setAccount] = useState<"checking" | "signed-out" | "signed-in">("checking");
  const [draft, setDraft] = useState("");
  const [projectId, setProjectId] = useState<string | undefined>(initialProjectId);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [conversationSearch, setConversationSearch] = useState("");
  const [searchResults, setSearchResults] = useState<Conversation[]>([]);
  const [editingConversationId, setEditingConversationId] = useState("");
  const [conversationTitle, setConversationTitle] = useState("");
  const [listsLoaded, setListsLoaded] = useState(false);
  const [didAutoResume, setDidAutoResume] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [preview, setPreview] = useState<{ dist: Record<string, string>; assets: Record<string, string> } | null>(null);
  const [previewPolls, setPreviewPolls] = useState(0);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [selectedFile, setSelectedFile] = useState("");
  const [panel, setPanel] = useState<"preview" | "files">("preview");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [repoName, setRepoName] = useState("");
  const [githubUser, setGithubUser] = useState<string | null>(null);
  const [githubConfigured, setGithubConfigured] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState("");

  const refreshLists = useCallback(async () => {
    const [projectResponse, conversationResponse, deploymentResponse] = await Promise.all([
      fetch("/api/projects").catch(() => null), fetch("/api/conversations").catch(() => null), fetch("/api/deployments").catch(() => null),
    ]);
    if (projectResponse?.ok) setProjects(((await projectResponse.json()) as { projects: Project[] }).projects);
    if (conversationResponse?.ok) setConversations(((await conversationResponse.json()) as { conversations: Conversation[] }).conversations);
    if (deploymentResponse?.ok) setDeployments(((await deploymentResponse.json()) as { deployments: Deployment[] }).deployments);
    setListsLoaded(true);
  }, []);

  const refreshMessages = useCallback(async (id: string) => {
    const response = await fetch(`/api/messages?conversationId=${encodeURIComponent(id)}`);
    if (response.ok) setMessages(((await response.json()) as { messages: Message[] }).messages);
  }, []);

  useEffect(() => {
    const client = browserAccount();
    if (!client) { setAccount("signed-out"); return; }
    void client.auth.getUser().then(({ data }) => {
      setAccount(data.user ? "signed-in" : "signed-out");
      if (data.user) void refreshLists();
    });
    const { data } = client.auth.onAuthStateChange((_event, current) => {
      setAccount(current?.user ? "signed-in" : "signed-out");
    });
    return () => data.subscription.unsubscribe();
  }, [refreshLists]);

  useEffect(() => {
    setProjectId(initialProjectId);
    setConversationId(undefined);
    setMessages([]);
    setSession(null);
    setPreview(null);
    setPreviewPolls(0);
    setFiles({});
    setSelectedFile("");
    setDidAutoResume(false);
  }, [initialProjectId]);

  useEffect(() => {
    if (!initialProjectId || !listsLoaded || didAutoResume) return;
    const latest = conversations.find((item) => item.project_id === initialProjectId);
    if (latest) { setConversationId(latest.id); void refreshMessages(latest.id); }
    setDidAutoResume(true);
  }, [initialProjectId, listsLoaded, didAutoResume, conversations, refreshMessages]);

  useEffect(() => {
    if (!conversationSearch.trim() || account !== "signed-in") { setSearchResults([]); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      void fetch(`/api/conversations?q=${encodeURIComponent(conversationSearch.trim())}`).then(async (response) => {
        if (alive && response.ok) setSearchResults((await response.json() as { conversations: Conversation[] }).conversations);
      });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [conversationSearch, account]);

  useEffect(() => {
    if (!session || (session.status !== "running" && !(session.plan.needsPreview && previewPolls < 15 && session.preview?.phase !== "ready" && session.preview?.phase !== "error"))) return;
    let alive = true;
    const poll = async () => {
      const response = await fetch(`/api/agent-turn?id=${encodeURIComponent(session.id)}`);
      if (!alive) return;
      if (!response.ok) { setProblem("The agent connection was interrupted. You can retry shortly."); return; }
      const body = await response.json() as { session: Session };
      setSession(body.session);
      if (body.session.status === "completed" && body.session.plan.needsPreview) setPreviewPolls((count) => count + 1);
      if (session.status === "running" && body.session.status !== "running") {
        void refreshMessages(body.session.conversationId);
        void refreshLists();
      }
    };
    const timer = window.setInterval(() => { void poll(); }, 2000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [session?.id, session?.status, session?.preview?.phase, previewPolls, refreshMessages, refreshLists]);

  useEffect(() => {
    if (!session || !session.plan.needsPreview || session.preview?.phase !== "ready") return;
    void fetch(`/api/agent-artifact?sessionId=${encodeURIComponent(session.id)}`).then(async (response) => {
      if (response.ok) setPreview(await response.json() as { dist: Record<string, string>; assets: Record<string, string> });
    });
  }, [session?.id, session?.preview?.phase]);

  useEffect(() => {
    if (!projectId || session?.status === "running") return;
    let alive = true;
    void fetch(`/api/project-files?projectId=${encodeURIComponent(projectId)}`).then(async (response) => {
      if (!response.ok || !alive) return;
      const loaded = (await response.json() as { files: Record<string, string> }).files;
      if (!alive) return;
      setFiles(loaded);
      setSelectedFile((current) => current && loaded[current] !== undefined ? current : Object.keys(loaded)[0] || "");
    });
    return () => { alive = false; };
  }, [projectId, session?.id, session?.status]);

  async function send(text: string) {
    const prompt = text.trim();
    if (!prompt || busy || session?.status === "running") return;
    setBusy(true);
    setProblem("");
    setPreview(null);
    setPreviewPolls(0);
    setPanel("preview");
    setDraft("");
    const response = await fetch("/api/agent-turn", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, conversationId, projectId }),
    }).catch(() => null);
    if (!response) { setProblem("Could not reach DevStation. Your message was not sent."); setBusy(false); return; }
    const body = await response.json() as { error?: string; session?: Session; reply?: string };
    if (!response.ok || !body.session) {
      setProblem(body.error || "DevStation could not start this task.");
      setDraft(prompt);
    } else {
      setSession(body.session);
      setConversationId(body.session.conversationId);
      setProjectId(body.session.projectId ?? undefined);
      await refreshMessages(body.session.conversationId);
      void refreshLists();
    }
    setBusy(false);
  }

  async function renameConversation(id: string) {
    const title = conversationTitle.trim();
    if (!title) return;
    const response = await fetch("/api/conversations", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, title }) });
    if (!response.ok) { setProblem("Could not rename this conversation."); return; }
    setConversations((current) => current.map((item) => item.id === id ? { ...item, title } : item));
    setSearchResults((current) => current.map((item) => item.id === id ? { ...item, title } : item));
    setEditingConversationId("");
  }

  async function openPublish() {
    setPublishOpen(true);
    setProblem("");
    setRepoName((current) => current || (currentProject?.title || "devstation-project").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, ""));
    const response = await fetch("/api/github");
    if (response.ok) {
      const status = await response.json() as { configured: boolean; user: { login: string } | null };
      setGithubConfigured(status.configured);
      setGithubUser(status.user?.login || null);
    }
  }

  async function publishProject() {
    if (!projectId || !repoName.trim() || publishing) return;
    setPublishing(true);
    setProblem("");
    const response = await fetch("/api/github-project", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId, repoName: repoName.trim() }),
    }).catch(() => null);
    const result = response ? await response.json() as { error?: string; repo?: { url: string } } : null;
    if (!response?.ok || !result?.repo) setProblem(result?.error || "GitHub could not publish this project.");
    else { setPublishedUrl(result.repo.url); setPublishOpen(false); void refreshLists(); }
    setPublishing(false);
  }

  const currentProject = projects.find((project) => project.id === projectId);
  const recent = (conversationSearch.trim() ? searchResults : conversations).filter((item) => !initialProjectId || item.project_id === initialProjectId).slice(0, 8);

  if (account === "checking") return <div className="mx-auto max-w-4xl px-6 py-20 text-sm text-muted-foreground">Opening your workspace…</div>;
  if (account === "signed-out") return <div className="mx-auto flex min-h-[70vh] max-w-3xl flex-col justify-center px-6">
    <p className="font-mono text-xs uppercase tracking-widest text-primary">DevStation Agent</p>
    <h1 className="mt-4 text-4xl font-semibold tracking-tight">What do you want to build or do?</h1>
    <p className="mt-4 max-w-xl text-base text-muted-foreground">Describe the outcome. DevStation will choose the right tools and explain each step.</p>
    <Link to="/login" className="mt-8 w-fit rounded-sm bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground">Sign in to start</Link>
  </div>;

  return <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-7xl flex-col px-5 py-8 sm:px-8 lg:px-10">
    <div className="flex items-start justify-between gap-4 border-b border-border pb-6">
      <div>
        <p className="font-mono text-xs uppercase tracking-[0.16em] text-primary">DevStation Agent</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{currentProject?.title || "What do you want to build or do?"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Describe the outcome. I’ll choose the right tools and show you what happens.</p>
      </div>
      <button type="button" onClick={() => { setDidAutoResume(true); setConversationId(undefined); setSession(null); setMessages([]); setPreview(null); }}
        className="flex shrink-0 items-center gap-2 border border-border px-3 py-2 text-xs hover:border-primary"><Plus className="h-3.5 w-3.5" />New conversation</button>
    </div>
    {import.meta.env.VITE_PRIVY_APP_ID && PasskeyNudge && <PasskeyNudge />}

    <div className={`grid flex-1 gap-8 py-7 ${preview || Object.keys(files).length ? "lg:grid-cols-[minmax(0,1fr)_minmax(320px,1fr)]" : "lg:grid-cols-[minmax(0,1fr)_250px]"}`}>
      <section aria-label="Conversation" className="flex min-w-0 flex-col">
        <div className="flex-1 space-y-7">
          {messages.length === 0 && <div className="grid gap-2 sm:grid-cols-2">
            {IDEAS.map((idea) => <button key={idea} type="button" onClick={() => idea === "Import a project" ? setImportOpen(true) : idea === "Start from a template" ? setTemplatesOpen(true) : setDraft(idea + ": ")}
              className="flex items-center justify-between border border-border px-4 py-3 text-left text-sm text-muted-foreground hover:border-primary hover:text-foreground">
              {idea}<ChevronRight className="h-4 w-4" /></button>)}
          </div>}
          {messages.map((message) => <article key={message.id} className={`max-w-3xl ${message.role === "user" ? "border-l-2 border-primary pl-4" : ""}`}>
            <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-meta">{message.role === "user" ? "You" : "DevStation"}</p>
            <div className="whitespace-pre-wrap text-sm leading-7">{message.content}</div>
          </article>)}
          {session?.status === "running" && <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />{session.progress || "Working on your request…"}
          </div>}
          {session?.reply && session.status === "running" && <p className="whitespace-pre-wrap text-sm leading-7">{session.reply}</p>}
          {session && session.plan.steps.length > 0 && <details className="border-t border-border pt-4 text-sm text-muted-foreground">
            <summary className="cursor-pointer">Work plan and technical details</summary>
            <ol className="mt-3 list-inside list-decimal space-y-1">{session.plan.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
            {session.events?.length > 0 && <div className="mt-4 space-y-1 font-mono text-xs">{session.events.map((event, index) => <p key={index}>{event.tool ? `${event.tool}: ` : ""}{event.message}</p>)}</div>}
          </details>}
          {session?.error && <div role="alert" className="text-sm text-warning"><p>{friendlyError(session.error)}</p><details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">Technical details</summary><pre className="mt-2 whitespace-pre-wrap">{session.error}</pre></details></div>}
          {session?.status === "completed" && session.plan.needsDeployment && projectId &&
            <DeploymentPanel key={session.id} projectId={projectId} files={files} networkHint={session.plan.network} />}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void send(draft); }} className="sticky bottom-3 mt-8 border border-border bg-surface p-3 focus-within:border-primary">
          <label htmlFor="agent-prompt" className="sr-only">Tell DevStation what you want to do</label>
          <textarea id="agent-prompt" rows={3} value={draft} onChange={(event) => setDraft(event.target.value)}
            placeholder="Describe what you want to build, change, deploy, or understand…"
            className="w-full resize-none bg-transparent p-2 text-sm outline-none placeholder:text-meta" />
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-xs text-meta">Ask in your own words</span>
            <button type="submit" disabled={!draft.trim() || busy || session?.status === "running"} aria-label="Send message"
              className="rounded-sm bg-primary p-2 text-primary-foreground disabled:opacity-50"><ArrowUp className="h-4 w-4" /></button>
          </div>
        </form>
        {problem && <p role="alert" className="mt-3 text-sm text-danger">{problem}</p>}
      </section>

      {preview || Object.keys(files).length ? <aside aria-label="Project details" className="min-w-0 border border-border">
        <div className="flex gap-5 border-b border-border px-4 py-3 text-xs">
          {preview && <button type="button" onClick={() => setPanel("preview")} className={panel === "preview" ? "text-primary" : "text-muted-foreground"}>Preview</button>}
          {Object.keys(files).length > 0 && <button type="button" onClick={() => setPanel("files")} className={panel === "files" || !preview ? "text-primary" : "text-muted-foreground"}>Files</button>}
          {projectId && !currentProject?.github_repo && !publishedUrl && Object.keys(files).length > 0 && <button type="button" onClick={() => void openPublish()} className="ml-auto text-muted-foreground hover:text-primary">GitHub</button>}
        </div>
        {publishOpen && <div className="border-b border-border p-4 text-sm">
          <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold">Publish to GitHub</h2><p className="mt-1 text-xs text-muted-foreground">Create a new private repository with these saved project files. This action publishes them outside DevStation.</p></div><button type="button" onClick={() => setPublishOpen(false)} className="text-xs text-muted-foreground">Close</button></div>
          {!githubConfigured ? <p className="mt-3 text-xs text-warning">GitHub sign-in is not configured for this site.</p> : !githubUser ? <a href={`/api/github?start=1&return=${encodeURIComponent(window.location.pathname)}`} className="mt-3 inline-block border border-primary px-3 py-2 text-xs text-primary">Connect GitHub</a> : <form onSubmit={(event) => { event.preventDefault(); void publishProject(); }} className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-xs text-muted-foreground">Repository under @{githubUser}<input value={repoName} onChange={(event) => setRepoName(event.target.value)} maxLength={90} required className="mt-1 block w-full border border-border bg-transparent px-2 py-2 text-sm text-foreground outline-none focus:border-primary" /></label>
            <button type="submit" disabled={publishing || !repoName.trim()} className="bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">{publishing ? "Publishing…" : "Create private repository"}</button>
          </form>}
        </div>}
        {(publishedUrl || currentProject?.github_repo) && <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">Repository: <a href={publishedUrl || `https://github.com/${currentProject?.github_repo}`} target="_blank" rel="noreferrer" className="text-primary underline">{publishedUrl || currentProject?.github_repo}</a></p>}
        {preview && panel === "preview" ? <PreviewFrame files={preview.dist} assets={preview.assets} dir="" chainName={session?.plan.network || "Selected network"} className="h-[560px]" />
          : <div className="grid min-h-[440px] grid-cols-[minmax(120px,35%)_minmax(0,1fr)]">
            <nav aria-label="Project files" className="max-h-[600px] overflow-auto border-r border-border p-2">{Object.keys(files).sort().slice(0, 300).map((path) => <button key={path} type="button" onClick={() => setSelectedFile(path)}
              className={`block w-full truncate px-2 py-1.5 text-left font-mono text-[11px] ${selectedFile === path ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`} title={path}>{path}</button>)}</nav>
            <div className="min-w-0"><p className="truncate border-b border-border px-3 py-2 font-mono text-xs text-muted-foreground" title={selectedFile}>{selectedFile}</p><pre className="max-h-[560px] overflow-auto p-3 font-mono text-xs leading-5">{(files[selectedFile] || "").slice(0, 100_000)}</pre></div>
          </div>}
      </aside> : <aside className="space-y-8">
        {projects.length > 0 && <section><h2 className="mb-3 font-mono text-xs uppercase tracking-widest text-meta">Recent projects</h2>
          <div className="space-y-2">{projects.slice(0, 5).map((project) => <Link key={project.id} to="/projects/$id" params={{ id: project.id }}
            className="block border-b border-border py-2 text-sm hover:text-primary">{project.title}</Link>)}</div></section>}
        {conversations.length > 0 && <section><h2 className="mb-3 font-mono text-xs uppercase tracking-widest text-meta">Conversations</h2>
          <label className="sr-only" htmlFor="conversation-search">Search conversations</label><input id="conversation-search" value={conversationSearch} onChange={(event) => setConversationSearch(event.target.value)} placeholder="Search conversations" className="mb-3 w-full border border-border bg-transparent px-2 py-2 text-xs outline-none focus:border-primary" />
          <div className="space-y-2">{recent.map((item) => editingConversationId === item.id ? <form key={item.id} onSubmit={(event) => { event.preventDefault(); void renameConversation(item.id); }} className="flex gap-1 border-b border-border py-2">
            <input autoFocus value={conversationTitle} onChange={(event) => setConversationTitle(event.target.value)} maxLength={160} className="min-w-0 flex-1 border border-border bg-transparent px-1 text-xs" aria-label="Conversation title" />
            <button type="submit" className="text-xs text-primary">Save</button>
          </form> : <div key={item.id} className="flex items-center gap-2 border-b border-border py-2"><button type="button" onClick={() => { setConversationId(item.id); setProjectId(item.project_id ?? undefined); setSession(null); setPreview(null); void refreshMessages(item.id); }}
            className="min-w-0 flex-1 truncate text-left text-sm text-muted-foreground hover:text-foreground">{item.title}</button><button type="button" onClick={() => { setEditingConversationId(item.id); setConversationTitle(item.title); }} className="text-[10px] text-meta hover:text-foreground">Rename</button></div>)}</div></section>}
        {deployments.length > 0 && <section><h2 className="mb-3 font-mono text-xs uppercase tracking-widest text-meta">Recent deployments</h2>
          <div className="space-y-2">{deployments.slice(0, 3).map((item) => <Link key={item.id} to="/deployments" className="block border-b border-border py-2 text-sm text-muted-foreground hover:text-primary">
            <span className="block truncate">{item.contract_address || "Contract deployment"}</span><span className="text-xs text-meta">Network {item.chain_id ?? "unknown"} · {new Date(item.created_at).toLocaleDateString()}</span>
          </Link>)}</div></section>}
      </aside>}
    </div>
    {importOpen && <ProjectImport close={() => setImportOpen(false)} />}
    {templatesOpen && <TemplatePicker close={() => setTemplatesOpen(false)} />}
  </div>;
}
