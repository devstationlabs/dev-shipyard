import { describe, expect, test } from "bun:test";
import { planIntent, type TaskPlan } from "./intent";
import type { ModelProvider } from "./providers/types";

function provider(plan: TaskPlan): ModelProvider {
  return {
    name: "fixture", model: "fixture",
    async generate() {
      return { text: JSON.stringify(plan), toolCalls: [], stopReason: "end_turn", model: "fixture",
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } };
    },
  };
}

describe("intent plan boundaries", () => {
  const base: TaskPlan = { kind: "QUESTION", goal: "Answer", project: "none", needsFiles: false,
    needsFrontend: false, needsPreview: false, needsDeployment: false, needsWallet: false,
    network: null, questions: [], steps: [], resultSurface: "conversation" };
  test("a contract explanation is conversational", async () => {
    const plan = await planIntent(provider({ ...base, kind: "EXPLANATION", goal: "Explain this contract", needsFiles: true }), { prompt: "Explain this contract" });
    expect(plan.needsPreview).toBe(false);
    expect(plan.needsDeployment).toBe(false);
  });
  test("a contract deployment has no frontend or preview", async () => {
    const plan = await planIntent(provider({ ...base, kind: "DEPLOYMENT", goal: "Deploy contract", project: "existing", needsFiles: true, needsDeployment: true, needsWallet: true, network: "QIE Testnet", resultSurface: "deployment" }), { prompt: "Deploy this contract to QIE Testnet" });
    expect(plan.needsFrontend).toBe(false);
    expect(plan.needsPreview).toBe(false);
  });
  test("a visual application can expose a preview", async () => {
    const plan = await planIntent(provider({ ...base, kind: "APPLICATION_BUILD", goal: "Build staking app", project: "create", needsFiles: true, needsFrontend: true, needsPreview: true, needsWallet: false, resultSurface: "preview" }), { prompt: "Build a staking application" });
    expect(plan.needsPreview).toBe(true);
  });
  test("inconsistent plans are refused before tool execution", async () => {
    await expect(planIntent(provider({ ...base, needsPreview: true }), { prompt: "Explain this contract" })).rejects.toThrow("valid task plan");
    await expect(planIntent(provider({ ...base, kind: "DEPLOYMENT", project: "existing", needsFrontend: true, needsPreview: true, needsDeployment: true, needsWallet: true }), { prompt: "Deploy this contract to QIE Testnet" })).rejects.toThrow("valid task plan");
  });
});
