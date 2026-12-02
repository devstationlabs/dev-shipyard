import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

// The hero's exploded stack: four isometric plates, one per stage of the
// DevStation pipeline, threaded on a single axis with a label for each. The
// active stage is drawn in the brand amber; the rest are line work. Pure SVG,
// so it scales with the column and inherits the theme.

export const LAYERS = ["WRITE", "COMPILE", "DEPLOY", "VERIFY"] as const;

const CX = 200;
const ROWS = [92, 228, 364, 500];
const PLATE_W = 158;
const PLATE_H = 64;

function rhombus(cx: number, cy: number, w: number, h: number) {
  return `${cx},${cy - h} ${cx + w},${cy} ${cx},${cy + h} ${cx - w},${cy}`;
}

/** An isometric box: top face, left face, right face. */
function Box({ cx, cy, w, h, d }: { cx: number; cy: number; w: number; h: number; d: number }) {
  return (
    <g>
      <polygon
        points={`${cx - w},${cy - d} ${cx},${cy + h - d} ${cx},${cy + h} ${cx - w},${cy}`}
        className="fill-[var(--stack-shade)]"
      />
      <polygon
        points={`${cx},${cy + h - d} ${cx + w},${cy - d} ${cx + w},${cy} ${cx},${cy + h}`}
        className="fill-[var(--stack-face)]"
      />
      <polygon points={rhombus(cx, cy - d, w, h)} className="fill-[var(--stack-top)]" />
    </g>
  );
}

/** Write: a pyramid, the idea taking a point. */
function Pyramid({ cy }: { cy: number }) {
  const b = cy - 6;
  return (
    <g>
      <polygon
        points={`${CX},${cy - 104} ${CX - 56},${b} ${CX},${b + 24}`}
        className="fill-[var(--stack-shade)]"
      />
      <polygon
        points={`${CX},${cy - 104} ${CX},${b + 24} ${CX + 56},${b}`}
        className="fill-[var(--stack-face)]"
      />
    </g>
  );
}

/** Compile: a cylinder with a bore through it. */
function Cylinder({ cy }: { cy: number }) {
  const top = cy - 46;
  const bottom = cy - 6;
  return (
    <g>
      <path
        d={`M${CX - 60},${top} L${CX - 60},${bottom} A60 24 0 0 0 ${CX + 60},${bottom} L${CX + 60},${top} Z`}
        className="fill-[var(--stack-face)]"
      />
      <ellipse cx={CX} cy={top} rx={60} ry={24} className="fill-[var(--stack-top)]" />
      <ellipse cx={CX} cy={top} rx={20} ry={8} className="fill-[var(--stack-shade)]" />
    </g>
  );
}

/** Deploy: a hexagonal prism. */
function Hexagon({ cy }: { cy: number }) {
  const t = cy - 40;
  const k = 28;
  const top = `${CX - 64},${t} ${CX - 32},${t - 20} ${CX + 32},${t - 20} ${CX + 64},${t} ${CX + 32},${t + 20} ${CX - 32},${t + 20}`;
  return (
    <g>
      <polygon
        points={`${CX - 64},${t} ${CX - 32},${t + 20} ${CX - 32},${t + 20 + k} ${CX - 64},${t + k}`}
        className="fill-[var(--stack-shade)]"
      />
      <polygon
        points={`${CX - 32},${t + 20} ${CX + 32},${t + 20} ${CX + 32},${t + 20 + k} ${CX - 32},${t + 20 + k}`}
        className="fill-[var(--stack-face)]"
      />
      <polygon
        points={`${CX + 32},${t + 20} ${CX + 64},${t} ${CX + 64},${t + k} ${CX + 32},${t + 20 + k}`}
        className="fill-[var(--stack-shade)]"
      />
      <polygon points={top} className="fill-[var(--stack-top)]" />
      <ellipse cx={CX} cy={t} rx={18} ry={7} className="fill-[var(--stack-shade)]" />
    </g>
  );
}

/** Verify: stacked blocks, the record onchain. */
function Blocks({ cy }: { cy: number }) {
  return (
    <g>
      <Box cx={CX} cy={cy - 4} w={74} h={30} d={20} />
      <Box cx={CX} cy={cy - 30} w={42} h={17} d={18} />
    </g>
  );
}

const SHAPES = [Pyramid, Cylinder, Hexagon, Blocks];

export function LayerStack({ active, className }: { active: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 470 580"
      className={cn("h-auto w-full", className)}
      role="img"
      aria-label="DevStation pipeline: write, compile, deploy, verify"
    >
      {/* The axis everything hangs on. */}
      <line x1={CX} y1={8} x2={CX} y2={572} className="stroke-current opacity-30" strokeWidth={1} />
      {ROWS.map((cy, i) => {
        const Shape = SHAPES[i];
        const on = i === active;
        return (
          <g
            key={LAYERS[i]}
            className="transition-opacity duration-500"
            style={
              {
                opacity: on ? 1 : 0.62,
                "--stack-top": on
                  ? "color-mix(in oklch, var(--color-primary) 45%, var(--color-background))"
                  : "color-mix(in oklch, var(--color-foreground) 14%, var(--color-background))",
                "--stack-face": on
                  ? "color-mix(in oklch, var(--color-primary) 30%, var(--color-background))"
                  : "color-mix(in oklch, var(--color-foreground) 9%, var(--color-background))",
                "--stack-shade": on
                  ? "color-mix(in oklch, var(--color-primary) 18%, var(--color-background))"
                  : "color-mix(in oklch, var(--color-foreground) 5%, var(--color-background))",
              } as CSSProperties
            }
          >
            {/* The plate the stage sits on. */}
            <polygon
              points={rhombus(CX, cy, PLATE_W, PLATE_H)}
              className={cn(
                "fill-transparent",
                on ? "stroke-primary" : "stroke-current opacity-40",
              )}
              strokeWidth={1}
            />
            <Shape cy={cy} />
            {/* Leader line from the axis to the label. */}
            <circle cx={CX} cy={cy} r={3.5} className={on ? "fill-primary" : "fill-current"} />
            <line
              x1={CX}
              y1={cy}
              x2={CX + 196}
              y2={cy}
              className={on ? "stroke-primary" : "stroke-current opacity-40"}
              strokeWidth={1}
            />
            <circle
              cx={CX + 196}
              cy={cy}
              r={3}
              className={on ? "fill-primary" : "fill-current opacity-70"}
            />
            <text
              x={CX + 208}
              y={cy + 4}
              className={cn(
                "font-mono text-[11.5px] tracking-wider",
                on ? "fill-primary" : "fill-current",
              )}
            >
              {LAYERS[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
