#!/usr/bin/env bun
// Fails when a tracked file holds something shaped like a real credential.
//
// Netlify scans the repository after every build and fails the deploy on a
// token-shaped string, even a fake one in a test: that is how a whole
// production deploy was lost to test fixtures. CI runs this first so the same
// thing fails in a pull request instead. Test fixtures build their fake keys
// from parts at runtime (see src/lib/agent/secrets.test.ts).
//
//   bun run scripts/check-secrets.ts

import { readFileSync } from "node:fs";

export const PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/ },
  { name: "GitHub fine-grained token", re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { name: "OpenRouter key", re: /\bsk-or-v1-[A-Za-z0-9]{16,}\b/ },
  { name: "Anthropic key", re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/ },
  { name: "OpenAI-style key", re: /\bsk-(?:proj-)?[A-Za-z0-9]{20,}\b/ },
  { name: "Stripe live key", re: /\b[sr]k_live_[A-Za-z0-9]{16,}\b/ },
  { name: "Netlify token", re: /\bnfp_[A-Za-z0-9]{30,}\b/ },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "Private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Resend key", re: /\bre_[A-Za-z0-9]{6,12}_[A-Za-z0-9]{20,}\b/ },
  // A raw wallet key is 64 hex digits, the same shape as a transaction hash,
  // and the repository is full of those (docs, explorer fixtures). So it is
  // only flagged where the line names it as a key: SPONSOR_PRIVATE_KEY=…,
  // privateKey: "0x…", "secret": "…".
  {
    name: "Raw private key",
    re: /(?:priv(?:ate)?[_ -]?key|secret|_PK\b|mnemonic|seed)["'`]?\s*[:=]\s*["'`]?(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/i,
  },
];

const SKIP =
  /(^|\/)(node_modules|dist|\.output|\.netlify)\/|\.(png|jpe?g|gif|webp|ico|woff2?|lottie|wasm|zip|gz)$|(^|\/)bun\.lock$/;

export function findSecrets(path: string, text: string): string[] {
  const hits: string[] = [];
  text.split("\n").forEach((line, i) => {
    for (const p of PATTERNS) if (p.re.test(line)) hits.push(`${path}:${i + 1} ${p.name}`);
  });
  return hits;
}

if (import.meta.main) {
  const files = Bun.spawnSync(["git", "ls-files", "-z"]).stdout.toString().split("\0");
  const hits = files
    .filter((f) => f && !SKIP.test(f))
    .flatMap((f) => {
      try {
        return findSecrets(f, readFileSync(f, "utf8"));
      } catch {
        return [];
      }
    });
  if (hits.length) {
    console.error("Credential-shaped strings found (build fakes from parts at runtime):");
    for (const h of hits) console.error(`  ${h}`);
    process.exit(1);
  }
  console.log(`No credential-shaped strings in ${files.length} tracked files.`);
}
