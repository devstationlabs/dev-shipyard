// Writes every DevStation brand file from the one mark in src/lib/brand/mark.ts:
//   public/favicon.svg, public/bimi-logo.svg, the Lottie loader
//   (src/assets/devstation-loader.json and public/devstation-loader.json),
//   and the SVG sources the PNG icons are rendered from (scripts/brand-icons.cjs).
//
//   bun scripts/brand-assets.ts && node scripts/brand-icons.cjs

import { mkdirSync, writeFileSync } from "node:fs";
import { MARK_FACES, MARK_H, MARK_TILE, MARK_W, pointsAttr } from "../src/lib/brand/mark";

const defs = (prefix: string) =>
  `<defs>${MARK_FACES.map(
    (f, i) =>
      `<linearGradient id="${prefix}${i}" x1="${f.dir[0]}" y1="${f.dir[1]}" x2="${f.dir[2]}" y2="${f.dir[3]}"><stop offset="0" stop-color="${f.from}"/><stop offset="1" stop-color="${f.to}"/></linearGradient>`,
  ).join("")}</defs>`;
const faces = (prefix: string) =>
  MARK_FACES.map(
    (f, i) => `<polygon fill="url(#${prefix}${i})" points="${pointsAttr(f.points)}"/>`,
  ).join("");

/** The mark on its black tile. `fill` is the share of the side the mark spans;
 *  `round` false for a full-bleed square (iOS and Android round it themselves). */
export function tile(size: number, fill: number, round: boolean): string {
  const scale = (size * fill) / MARK_H;
  const tx = (size - MARK_W * scale) / 2;
  const ty = (size - MARK_H * scale) / 2;
  const r = round ? size * 0.22 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${defs("g")}<rect width="${size}" height="${size}" rx="${r}" fill="${MARK_TILE}"/><g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(5)})">${faces("g")}</g></svg>`;
}

const out = (path: string, body: string) => {
  writeFileSync(new URL(`../${path}`, import.meta.url), body);
  console.log("wrote", path, body.length, "bytes");
};

out("public/favicon.svg", tile(64, 0.74, true));

// BIMI (the logo mail clients show next to DevStation's emails): SVG Tiny
// PS, square, solid background, a <title>.
out(
  "public/bimi-logo.svg",
  tile(512, 0.62, false)
    .replace("<svg ", '<svg version="1.2" baseProfile="tiny-ps" ')
    .replace(/ width="512" height="512">/, "><title>DevStation</title>"),
);

mkdirSync(new URL("../scripts/brand", import.meta.url), { recursive: true });
out("scripts/brand/icon-any.svg", tile(512, 0.7, true));
out("scripts/brand/icon-maskable.svg", tile(512, 0.5, false)); // inside the 80% safe zone
out("scripts/brand/icon-apple.svg", tile(512, 0.62, false));

// ── Lottie loader ─────────────────────────────────────────────────────────
// The faces fold in one after another, hold, and fade, on a loop: 2s at 60fps.
const FR = 60;
const OP = 120;
const W = 200;
const SCALE = 0.24;
const OX = (W - MARK_W * SCALE) / 2;
const OY = (W - MARK_H * SCALE) / 2;
const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
const ease = { o: { x: [0.33], y: [0] }, i: { x: [0.2], y: [1] } };
const ORDER = [
  "b-left",
  "b-bar",
  "a-topleft",
  "a-top",
  "a-right",
  "a-bottom",
  "a-bottomleft",
  "shade",
];

const layers = ORDER.map((id, n) => {
  const f = MARK_FACES.find((x) => x.id === id)!;
  const v = f.points.map(([x, y]) => [+(OX + x * SCALE).toFixed(2), +(OY + y * SCALE).toFixed(2)]);
  const xs = v.map((p) => p[0]);
  const ys = v.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // The gradient's ends: the corners of the face's box its direction names.
  const at = (u: number, lo: number, hi: number) => (u ? hi : lo);
  const start = [at(f.dir[0], x0, x1), at(f.dir[1], y0, y1)];
  const end = [at(f.dir[2], x0, x1), at(f.dir[3], y0, y1)];
  const t0 = n * 5; // staggered entry
  const enter = t0 + 16;
  return {
    ddd: 0,
    ind: n + 1,
    ty: 4,
    nm: id,
    sr: 1,
    ks: {
      o: {
        a: 1,
        k: [
          { t: t0, s: [0], ...ease },
          { t: enter, s: [100], ...ease },
          { t: 84, s: [100], ...ease },
          { t: 104, s: [0] },
        ],
      },
      r: { a: 0, k: 0 },
      p: {
        a: 1,
        k: [
          { t: t0, s: [0, 9, 0], ...ease },
          { t: enter, s: [0, 0, 0] },
        ],
      },
      a: { a: 0, k: [0, 0, 0] },
      s: { a: 0, k: [100, 100, 100] },
    },
    ao: 0,
    shapes: [
      {
        ty: "gr",
        nm: id,
        it: [
          {
            ty: "sh",
            ks: { a: 0, k: { i: v.map(() => [0, 0]), o: v.map(() => [0, 0]), v, c: true } },
          },
          {
            ty: "gf",
            o: { a: 0, k: 100 },
            r: 1,
            bm: 0,
            g: { p: 2, k: { a: 0, k: [0, ...rgb(f.from), 1, ...rgb(f.to)] } },
            s: { a: 0, k: start },
            e: { a: 0, k: end },
            t: 1,
          },
          {
            ty: "tr",
            p: { a: 0, k: [0, 0] },
            a: { a: 0, k: [0, 0] },
            s: { a: 0, k: [100, 100] },
            r: { a: 0, k: 0 },
            o: { a: 0, k: 100 },
            sk: { a: 0, k: 0 },
            sa: { a: 0, k: 0 },
          },
        ],
      },
    ],
    ip: 0,
    op: OP,
    st: 0,
    bm: 0,
  };
});

// A faint outline of the whole mark under the moving faces, so the tile is
// never empty, even on the very first frame.
const ghost = {
  ddd: 0,
  ind: ORDER.length + 1,
  ty: 4,
  nm: "ghost",
  sr: 1,
  ks: {
    o: { a: 0, k: 14 },
    r: { a: 0, k: 0 },
    p: { a: 0, k: [0, 0, 0] },
    a: { a: 0, k: [0, 0, 0] },
    s: { a: 0, k: [100, 100, 100] },
  },
  ao: 0,
  shapes: MARK_FACES.filter((f) => f.id !== "shade").map((f) => {
    const v = f.points.map(([x, y]) => [
      +(OX + x * SCALE).toFixed(2),
      +(OY + y * SCALE).toFixed(2),
    ]);
    return {
      ty: "gr",
      nm: `ghost-${f.id}`,
      it: [
        {
          ty: "sh",
          ks: { a: 0, k: { i: v.map(() => [0, 0]), o: v.map(() => [0, 0]), v, c: true } },
        },
        { ty: "fl", c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 }, r: 1, bm: 0 },
        {
          ty: "tr",
          p: { a: 0, k: [0, 0] },
          a: { a: 0, k: [0, 0] },
          s: { a: 0, k: [100, 100] },
          r: { a: 0, k: 0 },
          o: { a: 0, k: 100 },
          sk: { a: 0, k: 0 },
          sa: { a: 0, k: 0 },
        },
      ],
    };
  }),
  ip: 0,
  op: OP,
  st: 0,
  bm: 0,
};

// Lottie draws the first layer on top; the faces never overlap, so the order
// only keeps the list reading in the order the faces appear.
const lottie = {
  v: "5.9.0",
  fr: FR,
  ip: 0,
  op: OP,
  w: W,
  h: W,
  nm: "DevStation loader",
  ddd: 0,
  assets: [],
  // The ghost is listed last, so it is drawn underneath everything.
  layers: [...layers.reverse(), ghost],
};
const json = JSON.stringify(lottie);
out("src/assets/devstation-loader.json", json);
out("public/devstation-loader.json", json);
