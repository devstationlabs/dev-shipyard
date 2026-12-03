import { createFileRoute } from "@tanstack/react-router";
import { prepareModelCall, runModelCall } from "@/lib/coding-agent/model-call.server";
import { relayEnabled, relayStore, startRelay } from "@/lib/coding-agent/model-relay.server";

// The model proxy. A sandbox never holds a model key: for each model call of a
// turn it sends the conversation here with the turn's pass
// (lib/db/turn-token.server.ts), and this server checks the pass, checks that
// the sender may still use a premium model (on every call, so credit cannot
// run far past zero), makes the call with its own key, streams the reply back
// and records what the call cost against the sender
// (lib/coding-agent/model-call.server.ts).
//
// The reply is newline-delimited JSON: {"d": text} as prose arrives, {"k": 1}
// to keep a quiet connection open, then {"r": result} or {"e": message}.
//
// On Netlify, where a request is cut off at 60 seconds, a sandbox that says it
// can (x-devstation-relay: 1) is answered {"relay": id} instead, and collects
// the same lines from /api/agent/model/relay (lib/coding-agent/model-relay.server.ts).

export const Route = createFileRoute("/api/agent/model")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const relay = request.headers.get("x-devstation-relay") === "1" && relayEnabled();
        const job = await prepareModelCall(request);
        if (job instanceof Response) return job;

        if (relay) {
          const store = await relayStore();
          if (store) {
            const started = await startRelay(job, new URL(request.url).origin, store);
            if (started instanceof Response) return started;
            return Response.json(
              { ok: true, relay: started.id },
              { status: 202, headers: { "cache-control": "no-store" } },
            );
          }
        }

        const encoder = new TextEncoder();
        const abort = new AbortController();
        request.signal?.addEventListener("abort", () => abort.abort());
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const send = (line: unknown) => {
              try {
                controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
              } catch {
                // The sandbox went away; the call is aborted below.
              }
            };
            try {
              await runModelCall(job, send, abort.signal, { keepAliveMs: 15_000 });
            } finally {
              controller.close();
            }
          },
          cancel() {
            abort.abort();
          },
        });
        return new Response(stream, {
          headers: {
            "content-type": "application/x-ndjson; charset=utf-8",
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});
