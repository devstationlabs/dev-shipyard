import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { ClientOnly } from "@/components/shared/ClientOnly";

// Remix IDE inside DevStation: the real Remix (app.remix.live) embedded in the
// console, so nobody leaves DevStation to use it. Remix allows being framed.
//
// The QIE panel (/remix-plugin) runs inside this embedded Remix. Remix only
// loads plugins from its own directory by URL, so until QIE is listed there
// it is added once through Remix's plugin manager; Remix remembers it in this
// browser. The strip above the IDE says how, and hides once dismissed.

export const Route = createFileRoute("/launchkit/remix")({
  head: () => ({ meta: [{ title: "Remix IDE: DevStation" }] }),
  component: () => (
    <ClientOnly fallback={null}>
      <RemixIde />
    </ClientOnly>
  ),
});

// `nomobileredirect`: without it Remix sends phones and tablets to a
// "not supported on mobile" page on another site, which will not load here.
const REMIX_URL = "https://app.remix.live/?nomobileredirect";
const HIDE_KEY = "devstation-remix-qie-setup-done";

function RemixIde() {
  // This page is on the console's own host, which also serves the plugin.
  const pluginUrl = `${window.location.origin}/remix-plugin`;
  const [showSetup, setShowSetup] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      setShowSetup(localStorage.getItem(HIDE_KEY) !== "1");
    } catch {
      setShowSetup(true);
    }
  }, []);

  const dismiss = () => {
    setShowSetup(false);
    try {
      localStorage.setItem(HIDE_KEY, "1");
    } catch {
      /* fine */
    }
  };

  return (
    // The console's content area, edge to edge: Remix brings its own chrome.
    // Full height under the mobile top bar (49px); the whole screen on desktop.
    <div className="flex h-[calc(100dvh-49px)] flex-col md:h-dvh">
      {showSetup && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface px-3 py-2 font-mono text-[11px]">
          <span className="text-foreground">Add the QIE panel once:</span>
          <span className="text-muted-foreground">
            Plugins → Connect to an external plugin → name <b>qie</b>, Iframe, Side panel, URL
          </span>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(pluginUrl).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-primary hover:border-primary"
            title="Copy the plugin URL"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            <span className="max-w-[18rem] truncate">{pluginUrl}</span>
          </button>
          <button
            onClick={dismiss}
            className="ml-auto rounded p-0.5 text-meta hover:text-foreground"
            aria-label="Done, hide this"
            title="Done, hide this"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <iframe
        src={REMIX_URL}
        title="Remix IDE"
        // Remix needs its own storage and workers, so no sandbox: it is a
        // separate origin and cannot reach DevStation's pages or storage.
        allow="clipboard-read; clipboard-write"
        className="min-h-0 w-full flex-1 border-0 bg-background"
      />
    </div>
  );
}
