// DevStation plugins: what a plugin is, as data.
//
// A plugin is a manifest (this file) plus, optionally, a panel: a web page
// that runs in a sandboxed iframe and talks to DevStation only through the
// bridge (bridge.ts). Partners such as QIEDEX, QIELend and QIE ID add tools
// this way without touching DevStation's code: they host a manifest and a
// page, and anyone can install it by URL.
//
// What a manifest can declare, and what it changes:
//   contracts   named on DevStation's review screen (official plugins only:
//               a name there is a claim of identity, so only reviewed ones)
//   ai.context  given to DevStation's AI when the plugin is enabled
//   snippets    Solidity files the person can add to the editor
//   commands    terminal commands, run by the plugin's panel
//   panel       the plugin's own UI
//   permissions what the panel may ask for (the person grants them on install)

import { z } from "zod";

export const MANIFEST_VERSION = 1;

/** What a panel may ask DevStation for, beyond reading QIE chains. */
export const PERMISSIONS = {
  wallet: "Ask your wallet to send transactions (each one shows on DevStation's review screen)",
  editor: "Add files to the editor, in a folder of its own",
  terminal: "Add commands to the editor terminal and print there",
  faucet: "Ask DevStation's faucet for 1 test QIE for your wallet",
} as const;
export type Permission = keyof typeof PERMISSIONS;

/** QIE Testnet and QIE Mainnet. */
export const PLUGIN_NETWORKS = [1983, 1990] as const;

/** Terminal names DevStation already uses: a plugin cannot take them. */
export const RESERVED_IDS = new Set([
  "help",
  "clear",
  "compile",
  "solc",
  "ls",
  "cat",
  "test",
  "deploy",
  "verify",
  "share",
  "import",
  "build",
  "app",
  "create",
  "preview",
  "publish",
  "devstation",
  "plugins",
  "plugin",
]);

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const httpsUrl = z
  .string()
  .max(500)
  .url()
  .refine((u) => u.startsWith("https://"), "must be an https:// URL");
const text = (max: number) => z.string().trim().min(1).max(max);

const contractSchema = z.object({
  chainId: z.union([z.literal(1983), z.literal(1990)]),
  address: z.string().regex(ADDRESS, "must be a 0x address"),
  name: text(60),
  about: text(240),
  /** What each function does, in a sentence, for the review screen. */
  calls: z.record(z.string().regex(/^[A-Za-z_]\w{0,63}$/), text(240)).optional(),
});

const snippetSchema = z.object({
  name: text(60),
  /** Where it goes, under plugins/<id>/ in the editor. */
  path: z
    .string()
    .max(120)
    .regex(/^[A-Za-z0-9_][A-Za-z0-9_./-]*\.(sol|md)$/, "a relative .sol or .md path")
    .refine((p) => !p.split("/").includes(".."), "no .. in paths"),
  about: text(240).optional(),
  code: z.string().min(1).max(60_000),
});

const commandSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{0,23}$/, "lowercase letters, digits and -"),
  usage: text(80),
  about: text(160),
});

export const manifestSchema = z
  .object({
    manifest: z.literal(MANIFEST_VERSION),
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]{1,31}$/, "2–32 lowercase letters, digits and -, starting a letter"),
    name: text(40),
    version: z.string().regex(/^\d+\.\d+\.\d+$/, "like 1.0.0"),
    publisher: text(60),
    description: text(280),
    homepage: httpsUrl.optional(),
    /** One or two characters shown as the plugin's badge. */
    badge: z.string().trim().min(1).max(3).optional(),
    networks: z
      .array(z.union([z.literal(1983), z.literal(1990)]))
      .min(1)
      .max(2),
    permissions: z.array(z.enum(Object.keys(PERMISSIONS) as [Permission, ...Permission[]])).max(4),
    contracts: z.array(contractSchema).max(24).optional(),
    ai: z.object({ context: text(6000) }).optional(),
    snippets: z.array(snippetSchema).max(12).optional(),
    commands: z.array(commandSchema).max(20).optional(),
    panel: z
      .union([z.object({ url: httpsUrl }), z.object({ html: z.string().min(1).max(400_000) })])
      .optional(),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (RESERVED_IDS.has(m.id)) {
      ctx.addIssue({ code: "custom", message: `"${m.id}" is a DevStation command name` });
    }
    if (m.commands?.length && !m.permissions.includes("terminal")) {
      ctx.addIssue({ code: "custom", message: 'commands need the "terminal" permission' });
    }
    if (m.commands?.length && !m.panel) {
      ctx.addIssue({ code: "custom", message: "commands are run by the panel, so it needs one" });
    }
    for (const c of m.contracts ?? []) {
      if (!m.networks.includes(c.chainId)) {
        ctx.addIssue({ code: "custom", message: `contract ${c.name} is on a network not listed` });
      }
    }
    if (new Set(m.commands?.map((c) => c.name)).size !== (m.commands?.length ?? 0)) {
      ctx.addIssue({ code: "custom", message: "two commands have the same name" });
    }
  });

export type PluginManifest = z.infer<typeof manifestSchema>;
export type PluginContract = NonNullable<PluginManifest["contracts"]>[number];

/** Largest manifest accepted, as JSON text. */
export const MANIFEST_MAX_BYTES = 512_000;

export type ManifestCheck = { ok: true; manifest: PluginManifest } | { ok: false; reason: string };

export function checkManifest(raw: unknown): ManifestCheck {
  if (typeof raw === "string") {
    if (raw.length > MANIFEST_MAX_BYTES) return { ok: false, reason: "The manifest is too large." };
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, reason: "The manifest is not valid JSON." };
    }
  }
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length ? `${issue.path.join(".")}: ` : "";
    return { ok: false, reason: `The manifest is not valid. ${where}${issue.message}` };
  }
  return { ok: true, manifest: parsed.data };
}
