import type { GenerateInput, ModelProvider, ProviderMessage, ProviderResult } from "./types";

// The provider a sandbox uses: every model call goes to DevStation's own
// server (routes/api.agent.model.ts) with the turn's pass, and that server holds the
// model keys, checks the plan and meters the spend. Nothing in the sandbox can
// read a key, because there is none there.

/** Under the host's request-body limit (4.5 MB on Vercel), with room. */
const MAX_BODY = 3_800_000;

/** The longest a relayed call can run: the background function that makes it
 *  is stopped at 15 minutes. */
const RELAY_MAX_MS = 16 * 60_000;

type Frame = { d?: unknown; t?: unknown; r?: ProviderResult; e?: unknown };

export interface ProxyTarget {
  /** https://<site>/api/agent/model */
  url: string;
  /** The turn's sealed pass. */
  token: string;
}

export class ProxyProvider implements ModelProvider {
  readonly name = "devstation";

  private readonly target: ProxyTarget;

  constructor(
    target: ProxyTarget,
    readonly model: string,
    private readonly fetchImpl: typeof fetch = fetch,
    /** Silence on the stream after which it counts as dead (keep-alives
     *  arrive every 15 seconds). */
    private readonly idleMs = 90_000,
  ) {
    // A copy: the pass is renewed in place on each heartbeat.
    this.target = { ...target };
  }

  /** The pass now in use (renewed by heartbeat()). */
  get token(): string {
    return this.target.token;
  }

  /**
   * Check in with the site while there is work: the pass is renewed and the
   * project's machine kept up (routes/api.model.heartbeat.ts). "expired"
   * when the pass can no longer be renewed; "failed" when the site could not
   * be reached this time (the next beat tries again).
   */
  async heartbeat(): Promise<"ok" | "expired" | "failed"> {
    return heartbeat(this.target, this.fetchImpl);
  }

  async generate(input: GenerateInput): Promise<ProviderResult> {
    const payload = fitBody({
      system: input.system,
      messages: input.messages,
      tools: input.tools,
      maxTokens: input.maxTokens,
    });

    let res: Response | null = null;
    let lastError = "";
    // A cold function or a dropped connection before any answer is worth two
    // more tries; once the reply has started, a failure is final.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await this.fetchImpl(this.target.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.target.token}`,
            // Where a reply cannot stream for long (Netlify), the site may
            // answer {"relay": id} and the lines are collected by polling.
            "x-devstation-relay": "1",
          },
          body: payload,
          signal: input.signal,
        });
        if (res.status < 500) break;
        lastError = `DevStation's model service answered ${res.status}.`;
      } catch (error) {
        if (input.signal?.aborted) throw error;
        lastError = error instanceof Error ? error.message : String(error);
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    if (!res) throw new Error(lastError || "DevStation's model service could not be reached.");
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      throw new Error(
        data?.message || lastError || `DevStation's model service answered ${res.status}.`,
      );
    }

    let result: ProviderResult | null = null;
    let failure: string | null = null;
    const handle = (frame: Frame) => {
      if (typeof frame.d === "string") input.onDelta?.(frame.d);
      if (typeof frame.t === "number" && frame.t > 0) input.onThinking?.(frame.t);
      if (frame.r) result = frame.r;
      if (typeof frame.e === "string") failure = frame.e;
    };

    if ((res.headers.get("content-type") ?? "").includes("application/json")) {
      const data = (await res.json().catch(() => null)) as { relay?: unknown } | null;
      if (typeof data?.relay !== "string") {
        throw new Error("DevStation's model service sent an answer it could not read.");
      }
      await this.collect(data.relay, handle, input.signal);
    } else {
      await this.readStream(res.body, handle);
    }
    if (failure) throw new Error(failure);
    if (!result) throw new Error("The model's answer was cut off. Try again.");
    return result;
  }

  /** Read a streamed reply's lines. */
  private async readStream(body: ReadableStream<Uint8Array>, handle: (frame: Frame) => void) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const line = (text: string) => {
      if (!text.trim()) return;
      try {
        handle(JSON.parse(text) as Frame);
      } catch {
        // Not a line of ours.
      }
    };
    // The service sends a keep-alive every 15 seconds while the model works,
    // so a long silence means the stream is dead, not slow: give up rather
    // than leave the turn "running" with nothing coming.
    const read = () =>
      new Promise<Awaited<ReturnType<typeof reader.read>>>((resolve, reject) => {
        const timer = setTimeout(() => {
          void reader.cancel().catch(() => undefined);
          reject(new Error("DevStation's model service stopped answering. Try again."));
        }, this.idleMs);
        reader.read().then(
          (r) => {
            clearTimeout(timer);
            resolve(r);
          },
          (e) => {
            clearTimeout(timer);
            reject(e);
          },
        );
      });
    for (;;) {
      const { done, value } = await read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const l of lines) line(l);
    }
    line(buffer);
  }

  /**
   * Collect a relayed call's lines (routes/api.agent.model.relay.ts): each
   * poll waits up to 20 seconds for new lines. A cancelled turn stops the
   * call on the site too.
   */
  private async collect(id: string, handle: (frame: Frame) => void, signal?: AbortSignal) {
    const base = this.target.url.replace(/\/model$/, "/model/relay");
    const started = Date.now();
    let from = 0;
    let failures = 0;
    const cancel = () => {
      void this.fetchImpl(`${base}?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${this.target.token}` },
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      for (;;) {
        if (signal?.aborted) throw signal.reason ?? new Error("Cancelled.");
        if (Date.now() - started > RELAY_MAX_MS) {
          throw new Error("DevStation's model service stopped answering. Try again.");
        }
        let res: Response;
        try {
          const timeout = AbortSignal.timeout(45_000);
          res = await this.fetchImpl(`${base}?id=${encodeURIComponent(id)}&from=${from}`, {
            headers: { authorization: `Bearer ${this.target.token}` },
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          if (++failures > 5) throw new Error("DevStation's model service could not be reached.");
          await new Promise((r) => setTimeout(r, 1000 * failures));
          continue;
        }
        const data = (await res.json().catch(() => null)) as {
          lines?: Frame[];
          next?: number;
          done?: boolean;
          message?: string;
        } | null;
        if (res.status >= 500 || res.status === 429 || !data) {
          if (++failures > 5) {
            throw new Error(data?.message || `DevStation's model service answered ${res.status}.`);
          }
          await new Promise((r) => setTimeout(r, 1000 * failures));
          continue;
        }
        if (!res.ok) {
          throw new Error(data.message || `DevStation's model service answered ${res.status}.`);
        }
        failures = 0;
        for (const frame of data.lines ?? []) handle(frame);
        if (typeof data.next === "number") from = data.next;
        if (data.done) return;
      }
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  /** Tell the site a turn finished (for its records). Never throws. */
  async reportTurn(turn: {
    workspace: string;
    turn: number;
    phase: "idle" | "error" | "cancelled";
    steps: number;
    costUsd: number;
    changed: number;
    plan: boolean;
  }): Promise<void> {
    try {
      await this.fetchImpl(this.target.url.replace(/\/model$/, "/model/turn"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.target.token}`,
        },
        body: JSON.stringify(turn),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // The site also records a finished turn when it next sees it.
    }
  }
}

/** Renew a pass in place (see ProxyProvider.heartbeat). */
export async function heartbeat(
  target: ProxyTarget,
  fetchImpl: typeof fetch = fetch,
): Promise<"ok" | "expired" | "failed"> {
  try {
    const res = await fetchImpl(target.url.replace(/\/model$/, "/model/heartbeat"), {
      method: "POST",
      headers: { authorization: `Bearer ${target.token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) return "expired";
    if (!res.ok) return "failed";
    const data = (await res.json().catch(() => null)) as { token?: unknown } | null;
    if (typeof data?.token !== "string" || !data.token) return "failed";
    target.token = data.token;
    return "ok";
  } catch {
    return "failed";
  }
}

/**
 * Ask the site to fund a deployer wallet with test QIE
 * (routes/api.agent.fund.ts), with the turn's pass. Returns a line for the
 * model: what was sent, that the wallet already had enough, or why not.
 */
export async function fundDeployer(
  target: ProxyTarget,
  address: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  try {
    const res = await fetchImpl(target.url.replace(/\/model$/, "/fund"), {
      method: "POST",
      headers: { authorization: `Bearer ${target.token}`, "content-type": "application/json" },
      body: JSON.stringify({ address }),
      // The drip waits up to 15 seconds for the block.
      signal: AbortSignal.timeout(45_000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      funded?: boolean;
      confirmed?: boolean;
      amountQie?: number;
      explorer?: string | null;
      message?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return `It could not be funded automatically: ${
        data?.message ?? `the site answered ${res.status}`
      } Tell the person the address and that it needs test QIE on QIE Testnet, then check the balance with onchain before deploying.`;
    }
    if (!data.funded) {
      return "It already holds enough test QIE on QIE Testnet to deploy.";
    }
    const sent = `DevStation sent it ${data.amountQie ?? "some"} test QIE on QIE Testnet${
      data.explorer ? ` (${data.explorer})` : ""
    }`;
    return data.confirmed
      ? `${sent}; it has arrived. Deploy to QIE Testnet with onchain; there is nothing for the person to fund.`
      : `${sent}; the block was slow, so check the balance with onchain (cast balance $DEPLOYER_ADDRESS --rpc-url …) before deploying. There is nothing for the person to fund.`;
  } catch (e) {
    return `It could not be funded automatically (${
      e instanceof Error ? e.message : String(e)
    }). Tell the person the address and that it needs test QIE on QIE Testnet.`;
  }
}

/**
 * The request, kept under the body limit. A long run's history is mostly old
 * tool output and pictures, so those go first: pictures before the latest
 * message become a line saying so, then old tool results are shortened. The
 * newest messages are never touched.
 */
export function fitBody(payload: {
  system: string;
  messages: ProviderMessage[];
  tools?: unknown;
  maxTokens?: number;
}): string {
  let body = JSON.stringify(payload);
  if (body.length <= MAX_BODY) return body;
  const messages = payload.messages.map((m) => ({ ...m })) as ProviderMessage[];
  const keep = Math.max(0, messages.length - 6);
  for (let i = 0; i < keep; i++) {
    const m = messages[i];
    if (m.role === "user" && m.images?.length) {
      messages[i] = {
        role: "user",
        content: `${m.content}\n[${m.images.length} picture(s) left out to fit the request]`,
      };
    }
  }
  body = JSON.stringify({ ...payload, messages });
  for (let limit = 4000; body.length > MAX_BODY && limit >= 250; limit = Math.floor(limit / 2)) {
    for (let i = 0; i < keep; i++) {
      const m = messages[i];
      if (m.role === "tool" && m.content.length > limit) {
        messages[i] = {
          ...m,
          content: `${m.content.slice(0, limit)}\n…(shortened to fit the request)`,
        };
      }
    }
    body = JSON.stringify({ ...payload, messages });
  }
  return body;
}
