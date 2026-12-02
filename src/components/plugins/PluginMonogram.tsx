import { cn } from "@/lib/utils";
import { brandOf, logoOf } from "@/lib/plugins/official/brand";
import type { PluginManifest } from "@/lib/plugins/manifest";

// A plugin's tile: its two letters on its colours (official plugins have
// their own; others get a stable pair from their id).

export function PluginMonogram({
  manifest,
  size = 40,
  className,
}: {
  manifest: Pick<PluginManifest, "id" | "name" | "badge">;
  size?: number;
  className?: string;
}) {
  const { from, to } = brandOf(manifest.id);
  const logo = logoOf(manifest.id);
  if (logo)
    return (
      <span
        aria-hidden="true"
        className={cn("inline-flex shrink-0 items-center justify-center bg-[#0d0b1a]", className)}
        style={{
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.3),
          boxShadow: `0 6px 18px -8px ${from}, inset 0 0 0 1px rgba(255,255,255,.1)`,
        }}
      >
        <img
          src={logo}
          alt=""
          width={Math.round(size * 0.8)}
          height={Math.round(size * 0.8)}
          className="object-contain"
          style={{ width: Math.round(size * 0.8), height: Math.round(size * 0.8) }}
        />
      </span>
    );
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-sans font-bold tracking-wide text-white",
        className,
      )}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        fontSize: Math.max(9, Math.round(size * 0.34)),
        background: `linear-gradient(135deg, ${from}, ${to})`,
        boxShadow: `0 6px 18px -8px ${from}, inset 0 1px 0 rgba(255,255,255,.25)`,
      }}
    >
      {manifest.badge ?? manifest.name.slice(0, 2).toUpperCase()}
    </span>
  );
}

/** What shows while a plugin's panel starts. */
export function PluginLoading({ manifest }: { manifest: PluginManifest }) {
  return (
    <div
      className="absolute inset-0 z-10 flex flex-col bg-background"
      role="status"
      aria-label={`Starting ${manifest.name}`}
    >
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <PluginMonogram manifest={manifest} size={32} className="animate-pulse" />
        <div className="space-y-1.5">
          <div className="h-3 w-24 animate-pulse rounded-full bg-surface-2" />
          <div className="h-2.5 w-36 animate-pulse rounded-full bg-surface-2" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-[520px] space-y-3 p-4">
        <div className="h-44 animate-pulse rounded-[18px] bg-surface-2" />
        <div className="h-12 animate-pulse rounded-[14px] bg-surface-2" />
        <div className="grid grid-cols-3 gap-3">
          <div className="h-16 animate-pulse rounded-[14px] bg-surface-2" />
          <div className="h-16 animate-pulse rounded-[14px] bg-surface-2" />
          <div className="h-16 animate-pulse rounded-[14px] bg-surface-2" />
        </div>
        <p className="pt-2 text-center text-xs text-muted-foreground">Starting {manifest.name}…</p>
      </div>
    </div>
  );
}
