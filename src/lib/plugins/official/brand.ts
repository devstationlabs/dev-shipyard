// How each official plugin looks: its colours and monogram, shared by its
// panel (shell.ts) and its card on the Plugins page. Presentation only: the
// manifest is what a plugin is.

export interface PluginBrand {
  /** Gradient start and end: monogram, primary buttons, accents. */
  from: string;
  to: string;
  /** Two letters on the monogram. */
  mono: string;
  /** One line under the name in the panel's header. */
  tagline: string;
  /** The product's own logo mark (QIE's artwork), served from /plugins/logos/. */
  logo?: string;
}

export const OFFICIAL_BRANDS = {
  qiedex: {
    from: "#f97316",
    to: "#db2777",
    mono: "DX",
    tagline: "Swap on QIE's exchange",
    logo: "/plugins/logos/qiedex.png",
  },
  qielend: {
    from: "#0d9488",
    to: "#0369a1",
    mono: "QL",
    tagline: "Lend and borrow on QIE",
    logo: "/plugins/logos/qielend.png",
  },
  qieid: {
    from: "#7c3aed",
    to: "#c026d3",
    mono: "ID",
    tagline: ".qie names for wallets",
    logo: "/plugins/logos/qieid.png",
  },
  faucet: {
    from: "#0ea5e9",
    to: "#4f46e5",
    mono: "FT",
    tagline: "Test QIE for QIE Testnet",
    logo: "/plugins/logos/faucet.png",
  },
} as const satisfies Record<string, PluginBrand>;

export type OfficialBrandId = keyof typeof OFFICIAL_BRANDS;

/** A plugin's colours: its own when official, else a stable pair from its id. */
export function brandOf(id: string): { from: string; to: string } {
  const own = (OFFICIAL_BRANDS as Record<string, PluginBrand>)[id];
  if (own) return own;
  let x = 2166136261;
  for (let i = 0; i < id.length; i++) x = Math.imul(x ^ id.charCodeAt(i), 16777619);
  const hue = (x >>> 0) % 360;
  return { from: `hsl(${hue} 65% 52%)`, to: `hsl(${(hue + 45) % 360} 65% 40%)` };
}

/** An official plugin's logo path, or null (partners' plugins have none). */
export function logoOf(id: string): string | null {
  return (OFFICIAL_BRANDS as Record<string, PluginBrand>)[id]?.logo ?? null;
}
