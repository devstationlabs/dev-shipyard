import { z } from "zod";
import {
  providerForModel,
  type ProviderMessage,
  type ProviderTool,
  type ProviderUsage,
} from "@/lib/agent/providers";
import { costOfUsage, ratesFor } from "@/lib/agent/pricing";
import { isPremiumModel } from "@/lib/coding-agent/models";
import { accessOf, chargeFor, NO_LIMITS, type Access } from "@/lib/db/access.server";
import { limitProblem, turnKey, usageState } from "@/lib/billing/limits.server";
import { billingConfig } from "@/lib/billing/config.server";
import { dbConfigured, insert, insertReturning, update } from "@/lib/db/admin.server";
import { passFromRequest } from "@/lib/db/turn-token.server";
import { refuseNonMember } from "@/lib/access/members.server";
import { checkRateLimit } from "@/lib/rateLimit.server";

// One model call for a sandbox, in two halves:
//
//   prepareModelCall: check the turn's pass, the plan and the limits, and hold
//     the most the call can cost against the balance. Returns a ModelJob (plain
//     data) or the refusal to send back.
//   runModelCall: make the call with the server's key, report it line by line,
//     and settle the hold to what the call did cost.
//
// The halves are apart so the call can run where the request did not: on
// Netlify a request is cut off at 60 seconds and a long answer takes longer,
// so there the job is handed to a background function (lib/coding-agent/
// model-relay.server.ts) and the sandbox collects the lines by polling.
//
// Lines: {"d": text} as prose arrives, {"t": n} for n characters of reasoning,
// {"k": 1} to keep a quiet stream open, then {"r": result} or {"e": message}.

export const modelRequestBody = z.object({
  system: z.string().max(400_000),
  messages: z.array(z.record(z.string(), z.unknown())).max(4000),
  tools: z
    .array(
      z.object({
        name: z.string().max(120),
        description: z.string().max(8000),
        inputSchema: z.record(z.string(), z.unknown()),
      }),
    )
    .max(200)
    .optional(),
  maxTokens: z.number().int().min(1).max(128_000).optional(),
});

export type ModelRequestBody = z.infer<typeof modelRequestBody>;

/** Calls one account may make in ten minutes: a turn takes at most 150
 *  steps, and a queued message or a second project may run beside it. */
const CALLS_PER_WINDOW = 600;

/** Premium calls one account may start in a minute. A turn makes one call at
 *  a time, so this only bites calls fired side by side to outrun the balance. */
const PREMIUM_CALLS_PER_MINUTE = 20;

/** The longest answer a premium call may ask for. Each call is reserved
 *  against the balance at this size before it starts. */
export const PREMIUM_MAX_TOKENS = 32_000;

/** Tokens in a piece of text, roughly: for a charge when the provider's own
 *  count never arrived (the call was cut off). */
const tokensIn = (chars: number) => Math.ceil(chars / 4);

/** When plans cannot be read, the free model still runs, uncharged: a
 *  database hiccup should not stop the free tier. */
const FREE_FALLBACK: Access = {
  plan: "free",
  unlimited: false,
  billing: null,
  proUntil: null,
  portal: false,
  subscribed: false,
  proRequested: false,
  launch: 0,
  claimed: 0,
  spent: 0,
  balance: 0,
  slotsLeft: 0,
  launchCreditUsd: 0,
  limits: NO_LIMITS,
  premium: false,
  freeDailyUsd: null,
  freeUsedToday: 0,
  available: false,
};

export const modelFail = (status: number, message: string) =>
  Response.json({ ok: false, message }, { status });

/** Everything a model call needs once it has been allowed: plain data, so it
 *  can be stored and run by another function. */
export interface ModelJob {
  owner: string;
  workspace: string;
  model: string;
  premium: boolean;
  /** Free (within today's allowance) or charged to credit. */
  pay: "free" | "credit";
  /** The model_usage row holding this call's charge, if one was written. */
  reserved: number | null;
  turn: string;
  markup: number;
  inputTokens: number;
  maxTokens: number | undefined;
  body: Pick<ModelRequestBody, "system" | "messages" | "tools">;
}

/** Check a model request and hold its cost. A Response is a refusal. */
export async function prepareModelCall(request: Request): Promise<ModelJob | Response> {
  const pass = passFromRequest(request);
  if (!pass) return modelFail(401, "This turn's pass is missing or has expired.");
  // A pass outlives a removal of access by up to its renewals: ask.
  const refused = await refuseNonMember(pass.owner);
  if (refused) return refused;
  if (!(await checkRateLimit(`model:${pass.owner}`, CALLS_PER_WINDOW, 10 * 60_000))) {
    return modelFail(429, "Too many model calls. Wait a moment.");
  }
  const parsed = modelRequestBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return modelFail(400, "Malformed model request.");

  const premium = isPremiumModel(pass.model);
  // How this call is paid for: free (the free model within today's
  // allowance), or charged to credit at cost times the margin.
  let pay: "free" | "credit" = "free";
  // Whether a free call counts against a daily allowance (not for an
  // account with unlimited use, nor when the plan could not be read).
  let allowance = false;
  // The run this call belongs to, so its spend can be added up and held
  // to the run limit an admin set.
  const turn = turnKey(pass.workspace, pass.started);
  if (dbConfigured()) {
    let access: Access;
    try {
      access = await accessOf(pass.owner);
    } catch {
      if (premium) {
        return modelFail(503, "Plans could not be checked just now. Try again in a moment.");
      }
      access = { ...FREE_FALLBACK };
    }
    const charge = chargeFor(access, pass.model);
    if ("refused" in charge) return modelFail(402, charge.refused);
    // The limits an admin set, on every call: a run, a day, the runs in
    // a day, or the account paused. Unread usage stops a charged call
    // (it could run past a limit) but not a free one.
    const l = access.limits;
    if (l.paused || l.runLimitUsd !== null || l.dailyLimitUsd !== null || l.runsPerDay !== null) {
      let problem: string | null = null;
      try {
        problem = limitProblem(l, await usageState(pass.owner, turn));
      } catch {
        if (l.paused || charge.pay === "credit") {
          return modelFail(503, "Usage could not be checked just now. Try again in a moment.");
        }
      }
      if (problem) return modelFail(402, problem);
    }
    pay = charge.pay;
    allowance = pay === "free" && !access.unlimited && access.freeDailyUsd !== null;
  } else if (premium) {
    return modelFail(402, "Premium models need the database to be set up.");
  }
  const markup = billingConfig().markup;

  const chosen = providerForModel(pass.model);
  if ("problem" in chosen) return modelFail(503, chosen.problem);
  if (
    premium &&
    !(await checkRateLimit(`model-premium:${pass.owner}`, PREMIUM_CALLS_PER_MINUTE, 60_000))
  ) {
    return modelFail(429, "Too many premium model calls at once. Wait a moment.");
  }

  const maxTokens = premium
    ? Math.min(parsed.data.maxTokens ?? PREMIUM_MAX_TOKENS, PREMIUM_MAX_TOKENS)
    : parsed.data.maxTokens;
  const inputTokens = tokensIn(
    JSON.stringify([parsed.data.system, parsed.data.messages, parsed.data.tools]).length,
  );
  const job: ModelJob = {
    owner: pass.owner,
    workspace: pass.workspace.slice(0, 120),
    model: pass.model.slice(0, 60),
    premium,
    pay,
    reserved: null,
    turn,
    markup,
    inputTokens,
    maxTokens,
    body: {
      system: parsed.data.system,
      messages: parsed.data.messages,
      tools: parsed.data.tools,
    },
  };

  // A call paid from credit is charged before it starts, at the most it
  // can cost, and settled to what it did cost when it ends. Calls fired
  // side by side each see the others' charges, and a call cut off midway
  // keeps a charge: the provider bills it either way. A free call on a
  // daily allowance is held the same way (at no charge), so calls fired
  // side by side cannot all spend the same remaining allowance.
  if (pay === "credit" || allowance) {
    try {
      const held = await insertReturning<{ id: number }>("model_usage", {
        ...usageRow(job),
        ...chargeRow(job, chosen.provider.model, {
          inputTokens,
          outputTokens: maxTokens ?? PREMIUM_MAX_TOKENS,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }),
      });
      job.reserved = held?.id ?? null;
    } catch {
      job.reserved = null;
    }
    // A free call is not refused for want of a reservation: it is
    // recorded when it ends, as before.
    if (job.reserved === null && pay === "credit") {
      return modelFail(503, "This call could not be metered just now. Try again in a moment.");
    }
  }
  return job;
}

const usageRow = (job: ModelJob) => ({
  owner: job.owner,
  workspace: job.workspace,
  model: job.model,
  premium: job.premium,
  turn: job.turn,
});

function chargeRow(job: ModelJob, providerModel: string, usage: ProviderUsage) {
  const cost = Math.max(0, costOfUsage(usage, ratesFor(providerModel)));
  return {
    cost_usd: cost,
    // What the account is charged: nothing on the free allowance, and
    // nothing for an account with unlimited use. Written as 0, not left
    // empty: an empty charge on a premium call reads as "billed at cost" in
    // the balance, so a premium call made while unlimited would later eat
    // into credit bought after.
    billed_usd: job.pay === "credit" ? Number((cost * job.markup).toFixed(6)) : 0,
    input_tokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
    output_tokens: usage.outputTokens,
  };
}

/** Write what a call cost: settle its hold, or record it when none was held.
 *  Never throws. */
export async function settleModelCall(job: ModelJob, usage: ProviderUsage): Promise<void> {
  if (!dbConfigured()) return;
  const chosen = providerForModel(job.model);
  const providerModel = "problem" in chosen ? job.model : chosen.provider.model;
  try {
    const row = chargeRow(job, providerModel, usage);
    if (job.reserved !== null) await update("model_usage", `id=eq.${job.reserved}`, row);
    else await insert("model_usage", { ...usageRow(job), ...row });
  } catch (error) {
    // A reservation that cannot be settled stays at its full size: the
    // account is overcharged for one call, never undercharged.
    console.error("model_usage write failed", error);
  }
}

/** Release a hold for a call that never started. */
export function releaseModelCall(job: ModelJob): Promise<void> {
  if (job.reserved === null) return Promise.resolve();
  return settleModelCall(job, {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
}

/**
 * Make an allowed call and report it through `send`, ending with exactly one
 * {"r"} or {"e"} line. Settles the call's charge before the last line. Never
 * throws.
 */
export async function runModelCall(
  job: ModelJob,
  send: (line: Record<string, unknown>) => void,
  signal: AbortSignal,
  opts: { keepAliveMs?: number } = {},
): Promise<void> {
  const chosen = providerForModel(job.model);
  if ("problem" in chosen) {
    await releaseModelCall(job);
    send({ e: chosen.problem });
    return;
  }
  const { provider } = chosen;
  const keepAlive = opts.keepAliveMs ? setInterval(() => send({ k: 1 }), opts.keepAliveMs) : null;
  let streamed = 0;
  // Reasoning is passed on by size only, gathered for half a second at a
  // time: enough for a status line to count it as it grows.
  let thought = 0;
  const flushThought = setInterval(() => {
    if (thought > 0) {
      send({ t: thought });
      thought = 0;
    }
  }, 500);
  try {
    const result = await provider.generate({
      system: job.body.system,
      messages: job.body.messages as unknown as ProviderMessage[],
      tools: job.body.tools as ProviderTool[] | undefined,
      maxTokens: job.maxTokens,
      signal,
      onDelta: (chunk) => {
        streamed += chunk.length;
        send({ d: chunk });
      },
      onThinking: (chars) => {
        // Billed by the provider like any output.
        streamed += chars;
        thought += chars;
      },
    });
    await settleModelCall(job, result.usage);
    const cost = costOfUsage(result.usage, ratesFor(result.model || provider.model));
    send({ r: { ...result, usage: { ...result.usage, costUsd: cost } } });
  } catch (error) {
    // Cut off by the caller, or failed after answering: charged as estimated
    // from what was sent. A provider error before any answer (an outage, a
    // refusal) is not billed, so costs nothing.
    const charged = streamed > 0 || signal.aborted;
    if (charged || job.reserved !== null) {
      await settleModelCall(job, {
        inputTokens: charged ? job.inputTokens : 0,
        outputTokens: tokensIn(streamed),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      });
    }
    send({ e: error instanceof Error ? error.message.slice(0, 500) : "The model call failed." });
  } finally {
    if (keepAlive) clearInterval(keepAlive);
    clearInterval(flushThought);
  }
}
