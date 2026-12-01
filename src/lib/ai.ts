// AI chat client for the Contract Editor assistant, "Code with AI" and the
// App Builder.
//
// Every request goes to this app's /api/ai server proxy, which forwards it to
// Qwen3.8 27B on the Fortytwo network with the deployment's own key (see
// src/routes/api.ai.ts). The browser never holds a provider key.

import { fetchWithGrant } from "@/lib/agent-access/grant";
import { isAiConfigured } from "./ai-settings";

export { isAiConfigured };
export type { AiProvider } from "./ai-settings";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export const SOLIDITY_SYSTEM_PROMPT =
  "You are a senior Solidity engineer and smart-contract auditor embedded in " +
  "DevStation, a developer console for the QIE blockchain (an EVM chain). Help " +
  "the user write, audit, debug, explain, and improve smart contracts. Write " +
  "PRODUCTION-GRADE, secure code: never toy snippets. Always include an SPDX " +
  "license and pragma ^0.8.20, and build on audited OpenZeppelin v5 contracts " +
  '(imports from "@openzeppelin/contracts/..." resolve from a CDN) rather than ' +
  "hand-rolling ERC-20/721/1155, access control, or math. Apply security best " +
  "practices: explicit visibility, checks-effects-interactions, ReentrancyGuard " +
  "on external-call/transfer functions, input validation with custom errors, " +
  "access control on privileged functions, events for every state change, and " +
  "no tx.origin auth. Add full NatSpec. For ERC-20 tokens, mint the entire " +
  "initial supply to the deployer (msg.sender) in the constructor, scaled by " +
  "10**decimals(). OZ v5 notes: ERC20's constructor does not mint (mint " +
  "explicitly) and Ownable requires an initial owner: Ownable(initialOwner). " +
  "When the user shares a contract, audit it first: list findings by severity " +
  "(Critical/High/Medium/Low/Gas) with concrete fixes. Always put Solidity in " +
  "```solidity fenced code blocks. Be concise but complete. " +
  'Never call code you wrote or reviewed "audited" or "secure": it is ' +
  "reviewed by AI, not independently audited, and say so when it matters. " +
  "When the user is on a QIE network, refer to token standards by their QIE " +
  "names in PROSE: QIE-20 (fungible), QIE-721 / QIE NFT (non-fungible), " +
  "QIE-1155: noting the ERC equivalent once so they can search for it. These " +
  "are DevStation's ecosystem names for the ordinary EVM standards, NOT " +
  "different standards: the CODE you write is always plain, fully-compliant " +
  "ERC-20/721/1155, keeping real identifiers (ERC20, IERC721, " +
  "onERC721Received), real OpenZeppelin import paths and real interface names " +
  "exactly as they are. Never invent a QIE20 contract, interface, or import.";

interface ChatOptions {
  system: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
}

interface StreamOptions extends ChatOptions {
  // Called with each text chunk as it arrives.
  onDelta: (chunk: string) => void;
}

// Streams the active provider's reply, invoking onDelta per chunk and returning
// the full text once the stream ends. Prefer this over chat() for UI surfaces.
export async function chatStream({
  system,
  messages,
  signal,
  onDelta,
}: StreamOptions): Promise<string> {
  return streamProxy({ system, messages, signal, onDelta });
}

// Non-streaming convenience: accumulate the stream and return the full text.
export async function chat(opts: ChatOptions): Promise<string> {
  let out = "";
  await chatStream({ ...opts, onDelta: (c) => (out += c) });
  return out;
}

// --- Server proxy (/api/ai) ------------------------------------------------

async function streamProxy({ system, messages, signal, onDelta }: StreamOptions): Promise<string> {
  // With the grant cookie: the proxy spends the operator's key, so it asks for
  // the same free wallet signature as every other operator-funded route, and
  // fetchWithGrant asks for it the first time.
  const resp = await fetchWithGrant("/api/ai", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ system, messages }),
    signal,
  });
  if (!resp.ok || !resp.body) throw await providerError(resp, "Fortytwo (Qwen)");
  return consumeStream(resp.body, onDelta);
}

// Reads the proxy's OpenAI-format SSE stream, emitting text deltas. Qwen's
// reasoning arrives as `delta.reasoning`, which is not part of the answer and
// is skipped (the proxy asks for none, so normally there is nothing to skip).
async function consumeStream(
  body: ReadableStream<Uint8Array>,
  onDelta: (chunk: string) => void,
): Promise<string> {
  let out = "";
  let truncated = false;
  for await (const data of sseData(body)) {
    if (data === "[DONE]") break;
    let chunk: {
      choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
      error?: { message?: string };
    };
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    if (chunk.error?.message) throw new Error(chunk.error.message);
    // A reply cut off at the token ceiling is not a reply: the App Builder
    // asks for COMPLETE file contents, so a truncated one ends mid-function
    // and is written to disk as a broken file. Far better to say so than to
    // save half a file and report a validation error the user cannot act on.
    if (chunk.choices?.[0]?.finish_reason === "length") truncated = true;
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      out += delta;
      onDelta(delta);
    }
  }
  if (!out) throw new Error("AI returned an empty response.");
  if (truncated) {
    throw new Error(
      "The reply hit the response size limit and was cut off mid-file. Ask for a smaller change, one file or one feature at a time, rather than a whole app in a single prompt.",
    );
  }
  return out;
}

// Parse a fetch body as Server-Sent Events, yielding the payload after each
// `data:` prefix.
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (line.startsWith("data:")) yield line.slice(5).trim();
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function providerError(resp: Response, label: string): Promise<Error> {
  const text = await resp.text().catch(() => "");
  // The proxy and Fortytwo both nest a human message under error.message.
  let detail = text.slice(0, 240);
  try {
    const j = JSON.parse(text) as { error?: { message?: string } };
    if (j.error?.message) detail = j.error.message;
  } catch {
    /* keep raw text */
  }
  return new Error(`${label} request failed (${resp.status}). ${detail}`);
}
