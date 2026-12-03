import { useId } from "react";
import { MARK_FACES, MARK_H, MARK_TILE, MARK_W, pointsAttr } from "@/lib/brand/mark";
import { siteHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// The DevStation mark (see lib/brand/mark.ts): an impossible hexagon folded
// into a "D".
//   brand  white mark on its black tile: the default, readable on light and
//          dark themes alike
//   bare   the white mark alone, for dark surfaces that are its own backdrop
//   ink    one colour (currentColor), for the mark set on the amber tab
export function LogoMark({
  className,
  tone = "brand",
}: {
  className?: string;
  tone?: "brand" | "bare" | "ink";
}) {
  // Gradient ids per instance: a hidden copy (the closed mobile menu) must
  // not be the one every other copy's gradients point to.
  const uid = useId().replace(/:/g, "");
  const faces = MARK_FACES.map((f, i) => (
    <polygon
      key={f.id}
      points={pointsAttr(f.points)}
      fill={tone === "ink" ? "currentColor" : `url(#${uid}g${i})`}
      fillOpacity={tone === "ink" ? f.ink : undefined}
    />
  ));
  const defs =
    tone === "ink" ? null : (
      <defs>
        {MARK_FACES.map((f, i) => (
          <linearGradient
            key={f.id}
            id={`${uid}g${i}`}
            x1={f.dir[0]}
            y1={f.dir[1]}
            x2={f.dir[2]}
            y2={f.dir[3]}
          >
            <stop offset="0" stopColor={f.from} />
            <stop offset="1" stopColor={f.to} />
          </linearGradient>
        ))}
      </defs>
    );

  if (tone !== "brand") {
    return (
      <svg
        viewBox={`0 0 ${MARK_W} ${MARK_H}`}
        className={cn("h-7 w-7", tone === "ink" && "text-[#14110f]", className)}
        role="img"
        aria-label="DevStation"
        xmlns="http://www.w3.org/2000/svg"
      >
        {defs}
        {faces}
      </svg>
    );
  }
  // The tile: the mark at 72% of the square, centred, as in the artwork.
  const S = 1000;
  const scale = (S * 0.72) / MARK_H;
  const tx = (S - MARK_W * scale) / 2;
  const ty = (S - MARK_H * scale) / 2;
  return (
    <svg
      viewBox={`0 0 ${S} ${S}`}
      className={cn("h-7 w-7", className)}
      role="img"
      aria-label="DevStation"
      xmlns="http://www.w3.org/2000/svg"
    >
      {defs}
      <rect width={S} height={S} rx={S * 0.22} fill={MARK_TILE} />
      <rect
        x="6"
        y="6"
        width={S - 12}
        height={S - 12}
        rx={S * 0.22 - 6}
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.14"
        strokeWidth="12"
      />
      <g transform={`translate(${tx} ${ty}) scale(${scale})`}>{faces}</g>
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  // Clickable brand: navigates back to the landing page.
  return (
    <a href={siteHref("/")} className="flex items-center gap-2" aria-label="DevStation home">
      <LogoMark />
      {!compact && (
        <div>
          <div className="font-mono text-sm font-bold tracking-tight text-foreground">
            Dev<span className="text-primary">Station</span>
          </div>
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
            AI Developer OS
          </div>
        </div>
      )}
    </a>
  );
}
