import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createClient, type Session } from "@supabase/supabase-js";
import type { Terminal } from "./commands";

type AccountFile = {
  site: string;
  supabaseUrl: string;
  supabaseKey: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email: string;
  projectId: string | null;
  conversationId: string | null;
  cliSessionId?: string;
};
type Project = { id: string; title: string; kind: string };
type Conversation = { id: string; project_id: string | null; title: string };
type AgentSession = { id: string; conversationId: string; projectId: string | null; status: string; reply: string; progress: string; error?: string | null };

function accountPath() {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "devstation", "account.json");
}

function site() { return (process.env.DEVSTATION_URL || "https://console.devstation.online").replace(/\/+$/, ""); }

export function hasCloudAccount() { return readAccount() !== null; }

function readAccount(): AccountFile | null {
  try {
    const value = JSON.parse(readFileSync(accountPath(), "utf8")) as AccountFile;
    if (value.site && value.supabaseUrl && value.supabaseKey && value.refreshToken && value.email) return value;
  } catch { /* account has not been linked on this machine */ }
  return null;
}

function saveAccount(value: AccountFile) {
  const path = accountPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
}

async function config() {
  const response = await fetch(`${site()}/api/client-config`);
  if (!response.ok) throw new Error("The DevStation account service is unavailable");
  const value = await response.json() as { supabaseUrl: string; supabaseKey: string };
  if (!value.supabaseUrl || !value.supabaseKey) throw new Error("DevStation account settings are incomplete");
  return value;
}

function supabase(value: AccountFile | { supabaseUrl: string; supabaseKey: string }) {
  return createClient(value.supabaseUrl, value.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

function saveSession(current: AccountFile, session: Session) {
  const next = { ...current, accessToken: session.access_token, refreshToken: session.refresh_token, expiresAt: session.expires_at || 0 };
  saveAccount(next);
  return next;
}

async function authorizedAccount(): Promise<AccountFile> {
  let value = readAccount();
  if (!value) throw new Error("Sign in first with `devstation login`.");
  if (value.site !== site()) throw new Error("This login belongs to another DevStation URL. Sign in again for this site.");
  if (value.expiresAt < Math.floor(Date.now() / 1000) + 60) {
    const { data, error } = await supabase(value).auth.refreshSession({ refresh_token: value.refreshToken });
    if (error || !data.session) throw new Error("Your DevStation session expired. Sign in again.");
    value = saveSession(value, data.session);
  }
  return value;
}

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  let account = await authorizedAccount();
  const request = async () => fetch(`${account.site}${path}`, { ...options,
    headers: { authorization: `Bearer ${account.accessToken}`, "content-type": "application/json", ...options.headers },
  });
  let response = await request();
  if (response.status === 401) {
    const { data, error } = await supabase(account).auth.refreshSession({ refresh_token: account.refreshToken });
    if (error || !data.session) throw new Error("Your DevStation session expired. Sign in again.");
    account = saveSession(account, data.session);
    response = await request();
  }
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || `DevStation returned ${response.status}`);
  return body;
}

export async function cloudLogin(terminal: Terminal) {
  try {
    const { supabaseUrl, supabaseKey } = await config();
    const email = (await terminal.ask("DevStation email: ")).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
    const client = supabase({ supabaseUrl, supabaseKey });
    const { error: sendError } = await client.auth.signInWithOtp({ email });
    if (sendError) throw sendError;
    terminal.out("Check your email for a sign-in code. The code is not shown here.");
    const code = (await (terminal.askSecret ? terminal.askSecret("Email code: ") : terminal.ask("Email code: "))).trim();
    const { data, error } = await client.auth.verifyOtp({ email, token: code, type: "email" });
    if (error || !data.session) throw new Error(error?.message || "The email code could not be verified.");
    saveAccount({ site: site(), supabaseUrl, supabaseKey, accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token, expiresAt: data.session.expires_at || 0, email,
      projectId: null, conversationId: null });
    try {
      const created = await api<{ id: string }>("/api/cli-session", { method: "POST", body: JSON.stringify({ deviceName: "DevStation CLI" }) });
      const saved = readAccount();
      if (saved) saveAccount({ ...saved, cliSessionId: created.id });
    } catch { terminal.err("Account signed in; CLI activity could not be registered yet."); }
    terminal.out(`Signed in to DevStation as ${email}.`);
    return 0;
  } catch (error) { terminal.err(error instanceof Error ? error.message : "Sign-in failed"); return 1; }
}

export async function cloudLogout(terminal: Terminal) {
  const current = readAccount();
  if (!current) { terminal.out("No DevStation account is signed in."); return 0; }
  if (current.cliSessionId) await api(`/api/cli-session?id=${encodeURIComponent(current.cliSessionId)}`, { method: "DELETE" }).catch(() => undefined);
  try {
    const client = supabase(current);
    await client.auth.setSession({ access_token: current.accessToken, refresh_token: current.refreshToken });
    await client.auth.signOut({ scope: "local" });
  } catch { /* Removing the credential on this device is still required. */ }
  if (existsSync(accountPath())) unlinkSync(accountPath());
  terminal.out("Signed out of DevStation on this device.");
  return 0;
}

export async function cloudWhoami(terminal: Terminal) {
  try {
    const current = await authorizedAccount();
    const { data, error } = await supabase(current).auth.getUser(current.accessToken);
    if (error || !data.user) throw new Error("Your session is invalid. Sign in again.");
    terminal.out(`${data.user.email || current.email}${current.projectId ? ` · project ${current.projectId}` : ""}`);
    return 0;
  } catch (error) { terminal.err(error instanceof Error ? error.message : "Account unavailable"); return 1; }
}

export async function cloudProjects(terminal: Terminal) {
  try {
    const { projects } = await api<{ projects: Project[] }>("/api/projects");
    if (!projects.length) terminal.out("No projects yet. Describe what you want to build in `devstation`.");
    for (const project of projects) terminal.out(`${project.id}  ${project.title}  (${project.kind})`);
    return 0;
  } catch (error) { terminal.err(error instanceof Error ? error.message : "Projects unavailable"); return 1; }
}

export async function cloudUse(terminal: Terminal, id: string) {
  try {
    const current = await authorizedAccount();
    const { projects } = await api<{ projects: Project[] }>("/api/projects");
    const project = projects.find((item) => item.id === id || item.id.startsWith(id));
    if (!project) throw new Error("Project not found. Run `devstation projects` for available IDs.");
    const { conversations } = await api<{ conversations: Conversation[] }>(`/api/conversations?projectId=${encodeURIComponent(project.id)}`);
    const next = { ...(readAccount() || current), projectId: project.id, conversationId: conversations[0]?.id ?? null };
    saveAccount(next);
    if (next.cliSessionId) await api("/api/cli-session", { method: "PATCH", body: JSON.stringify({ id: next.cliSessionId, projectId: next.projectId, conversationId: next.conversationId }) }).catch(() => undefined);
    terminal.out(`Using ${project.title}. ${conversations.length ? "The latest conversation is ready to continue." : "Start a conversation with `devstation`."}`);
    return 0;
  } catch (error) { terminal.err(error instanceof Error ? error.message : "Could not select project"); return 1; }
}

async function sendTurn(terminal: Terminal, prompt: string) {
  const account = await authorizedAccount();
  const { session } = await api<{ session: AgentSession }>("/api/agent-turn", { method: "POST", body: JSON.stringify({
    prompt, projectId: account.projectId, conversationId: account.conversationId,
  }) });
  const next = { ...(readAccount() || account), projectId: session.projectId, conversationId: session.conversationId };
  saveAccount(next);
  if (next.cliSessionId) await api("/api/cli-session", { method: "PATCH", body: JSON.stringify({ id: next.cliSessionId, projectId: next.projectId, conversationId: next.conversationId }) }).catch(() => undefined);
  let current = session;
  let lastStatus = "";
  while (current.status === "running") {
    await new Promise((resolve) => setTimeout(resolve, 1800));
    current = (await api<{ session: AgentSession }>(`/api/agent-turn?id=${encodeURIComponent(current.id)}`)).session;
    if (current.progress && current.progress !== lastStatus) { terminal.out(`· ${current.progress}`); lastStatus = current.progress; }
  }
  if (current.reply) terminal.out(current.reply);
  if (current.error) terminal.err(current.error);
  return current.status === "failed" ? 1 : 0;
}

export async function cloudChat(terminal: Terminal, firstPrompt = "") {
  try {
    const account = await authorizedAccount();
    terminal.out(`DevStation Agent · ${account.email}${account.projectId ? ` · project ${account.projectId}` : ""}`);
    if (firstPrompt.trim()) return await sendTurn(terminal, firstPrompt);
    while (true) {
      const prompt = (await terminal.ask("You › ")).trim();
      if (!prompt || prompt === "/exit" || prompt === "/quit") return 0;
      await sendTurn(terminal, prompt);
    }
  } catch (error) { terminal.err(error instanceof Error ? error.message : "Agent unavailable"); return 1; }
}
