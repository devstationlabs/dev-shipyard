// The DevStation mark: an impossible hexagon folded into a "D", drawn as flat
// faces so it stays crisp from a 16px favicon to a splash screen. One source
// for the React component, the icon files and the Lottie loader
// (scripts/brand-assets.ts), so they can never drift apart.
//
// Coordinates are in a 600 x 704 box; each face carries the gradient that
// gives the ribbon its fold (from, to, and the direction as x1 y1 x2 y2 in
// the face's bounding box).

export const MARK_W = 600;
export const MARK_H = 704;

export interface MarkFace {
  id: string;
  points: Array<[number, number]>;
  from: string;
  to: string;
  dir: [number, number, number, number];
  /** Opacity in the single-colour ("ink") version, so folds still read. */
  ink: number;
}

export const MARK_FACES: MarkFace[] = [
  {
    id: "a-topleft",
    points: [
      [175, 42],
      [228, 11],
      [230, 141],
      [175, 172],
    ],
    from: "#ffffff",
    to: "#d6d6d8",
    dir: [0, 0, 0, 1],
    ink: 0.78,
  },
  {
    id: "a-top",
    points: [
      [228, 11],
      [589, 228],
      [484, 292],
      [230, 141],
    ],
    from: "#ffffff",
    to: "#e2e2e4",
    dir: [0, 0, 1, 1],
    ink: 1,
  },
  {
    id: "a-right",
    points: [
      [589, 228],
      [589, 537],
      [484, 477],
      [484, 292],
    ],
    from: "#f4f4f5",
    to: "#c9c9cc",
    dir: [0, 0, 0, 1],
    ink: 0.82,
  },
  {
    id: "a-bottom",
    points: [
      [589, 537],
      [324, 693],
      [321, 575],
      [484, 477],
    ],
    from: "#dedee0",
    to: "#fbfbfb",
    dir: [1, 0, 0, 1],
    ink: 0.92,
  },
  {
    id: "a-bottomleft",
    points: [
      [324, 693],
      [159, 590],
      [251, 535],
      [321, 575],
    ],
    from: "#d4d4d6",
    to: "#f0f0f1",
    dir: [0, 0, 1, 1],
    ink: 0.7,
  },
  {
    id: "b-left",
    points: [
      [10, 136],
      [118, 77],
      [119, 417],
      [10, 493],
    ],
    from: "#ffffff",
    to: "#e4e4e6",
    dir: [0, 0, 0, 1],
    ink: 1,
  },
  {
    id: "b-bar",
    points: [
      [10, 493],
      [119, 417],
      [325, 296],
      [387, 332],
      [387, 381],
      [107, 549],
    ],
    from: "#f6f6f7",
    to: "#cdcdd0",
    dir: [1, 0, 0, 1],
    ink: 0.86,
  },
  {
    id: "shade",
    points: [
      [175, 172],
      [230, 141],
      [233, 230],
      [198, 210],
    ],
    from: "#3d3d40",
    to: "#1c1c1e",
    dir: [0, 0, 0, 1],
    ink: 0.35,
  },
];

/** Background of the mark's tile: the black of the original artwork. */
export const MARK_TILE = "#08090b";

export const pointsAttr = (p: Array<[number, number]>) => p.map(([x, y]) => `${x},${y}`).join(" ");
