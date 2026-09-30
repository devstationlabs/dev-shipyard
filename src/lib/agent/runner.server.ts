export type RunnerView = {
  id: string;
  phase: "idle" | "running" | "error" | "cancelled";
  status: string;
  reply: string;
  error: string | null;
  events: Array<{ kind: string; message: string; tool?: string; at?: string }>;
  preview: { phase: string };
};

export async function runner(path: string, owner: string, init?: RequestInit): Promise<{
  ok: boolean; status: number; workspace?: RunnerView; files?: Record<string, string>; message?: string;
}> {
  const base = process.env.RUNNER_URL?.replace(/\/+$/, "");
  const key = process.env.RUNNER_TOKEN;
  if (!base || !key) return { ok: false, status: 503, message: "Agent runner is not configured" };
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-devstation-owner": `account:${owner}`, "x-devstation-caller": `account:${owner}` },
  }).catch(() => null);
  if (!response) return { ok: false, status: 502, message: "Agent runner could not be reached" };
  const body = await response.json().catch(() => ({})) as { workspace?: RunnerView; files?: Record<string, string>; message?: string };
  return { ok: response.ok, status: response.status, ...body };
}
