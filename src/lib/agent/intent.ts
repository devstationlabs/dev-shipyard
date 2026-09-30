import { z } from "zod";
import type { ModelProvider, ProviderMessage } from "./providers/types";

export const TaskKind = z.enum([
  "QUESTION", "EXPLANATION", "RESEARCH", "CODE_GENERATION", "CODE_MODIFICATION",
  "DEBUGGING", "SMART_CONTRACT", "APPLICATION_BUILD", "DEPLOYMENT", "VERIFICATION",
  "TESTING", "SECURITY_REVIEW", "ONCHAIN_INTERACTION", "PROJECT_CONFIGURATION",
  "FRONTEND_GENERATION", "TEMPLATE_USAGE", "EXISTING_PROJECT_IMPORT", "GITHUB_TASK", "CLI_TASK",
]);

export const TaskPlan = z.object({
  kind: TaskKind,
  goal: z.string().min(1).max(500),
  project: z.enum(["none", "create", "existing"]),
  needsFiles: z.boolean(),
  needsFrontend: z.boolean(),
  needsPreview: z.boolean(),
  needsDeployment: z.boolean(),
  needsWallet: z.boolean(),
  network: z.string().nullable(),
  questions: z.array(z.string().min(1)).max(3),
  steps: z.array(z.string().min(1)).max(12),
  resultSurface: z.enum(["conversation", "code", "preview", "contract", "deployment", "tests", "logs"]),
});
export type TaskPlan = z.infer<typeof TaskPlan>;

const SYSTEM = `You plan a task for DevStation, an AI developer environment. Return ONLY JSON matching the supplied schema. Understand the user's actual request using conversation and project context. Never assume every task is an app. A contract-only task does not need a frontend or preview. Questions and explanations do not create projects or run commands. Modifying an existing project must reuse it. A visual app benefits from a preview; contract deployment, tests, verification, security review and CLI tasks do not unless the user explicitly asks for one. For a request to inspect a recorded deployment transaction or decode its event logs, choose resultSurface logs and a read-only onchain task; a wallet is not required to read it. Ask only questions that materially change the result; use safe defaults otherwise. A deployment or onchain write needs a later, explicit authorization, not permission inferred from this plan. The plan is advisory: server policy authorizes every tool action.`;

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(trimmed);
}

/** A model plans from context; a schema and consistency checks reject invalid plans. */
export async function planIntent(
  provider: ModelProvider,
  request: { prompt: string; projectContext?: string; history?: ProviderMessage[] },
): Promise<TaskPlan> {
  const messages: ProviderMessage[] = [
    ...(request.history ?? []).slice(-12),
    { role: "user", content: `Current project: ${request.projectContext || "None selected"}\nRequest: ${request.prompt}` },
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await provider.generate({
      system: `${SYSTEM}\nRequired JSON fields: kind (one of ${TaskKind.options.join(", ")}), goal (string), project (none|create|existing), needsFiles (boolean), needsFrontend (boolean), needsPreview (boolean), needsDeployment (boolean), needsWallet (boolean), network (string|null), questions (string[]), steps (string[]), resultSurface (conversation|code|preview|contract|deployment|tests|logs).`,
      messages: attempt ? [...messages, { role: "user", content: "The previous plan was invalid. Return valid JSON with consistent fields." }] : messages,
      maxTokens: 1200,
    });
    try {
      const plan = TaskPlan.parse(extractJson(result.text));
      if (plan.needsPreview && !plan.needsFrontend) throw new Error("Preview needs a visual frontend");
      if ((plan.kind === "DEPLOYMENT" || plan.kind === "VERIFICATION" || plan.kind === "TESTING" || plan.kind === "SECURITY_REVIEW") &&
          (plan.needsPreview || plan.needsFrontend)) throw new Error("This task does not require a visual application");
      if (plan.kind === "DEPLOYMENT" && (!plan.needsDeployment || !plan.needsWallet)) throw new Error("Deployment requires a wallet authorization step");
      if ((plan.kind === "QUESTION" || plan.kind === "EXPLANATION") &&
          (plan.needsDeployment || plan.needsPreview || plan.project === "create")) {
        throw new Error("An explanation cannot deploy or create a project");
      }
      return plan;
    } catch {
      if (attempt) throw new Error("The agent could not make a valid task plan. Please try again.");
    }
  }
  throw new Error("No task plan was returned");
}
