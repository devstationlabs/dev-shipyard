/**
 * Build the base snapshot that new Coding Agent workspaces start from.
 *
 * Vercel's sandbox image has Node and Bun but no Foundry and no browser, so
 * without this every new project spent minutes installing them on its first
 * contract or screenshot, and the browser install failed on the image's Ubuntu
 * 26.04 until Playwright was told to use its Ubuntu 24.04 build.
 *
 * This makes one sandbox, installs both, checks they work, and saves it as a
 * snapshot that never expires. Set the printed id as SANDBOX_BASE_SNAPSHOT on
 * the site and redeploy; new workspaces then start with both already there.
 * Run it again when Foundry or PLAYWRIGHT_VERSION changes.
 *
 *   SANDBOX_VERCEL_TOKEN=… SANDBOX_VERCEL_TEAM_ID=… SANDBOX_VERCEL_PROJECT_ID=… \
 *     bun run sandbox:base
 */
import { Sandbox } from "@vercel/sandbox";
import { sandboxCredentials } from "../src/lib/orchestrator/sandbox.server";
import { PLAYWRIGHT_VERSION } from "../src/lib/agent/screenshot";

const FOUNDRY = "v1.10.1";
const FOUNDRY_SHA256 = "577ba5548f74748c7e75bd324a98084b8812b1a34001b5c9527c832975ad06bc";
const FOUNDRY_URL = `https://github.com/foundry-rs/foundry/releases/download/${FOUNDRY}/foundry_${FOUNDRY}_linux_amd64.tar.gz`;

const credentials = sandboxCredentials();
if (!("token" in credentials)) {
  console.error(
    "Set SANDBOX_VERCEL_TOKEN, SANDBOX_VERCEL_TEAM_ID and SANDBOX_VERCEL_PROJECT_ID first.",
  );
  process.exit(1);
}

async function step(
  sandbox: Sandbox,
  label: string,
  script: string,
  sudo = false,
): Promise<string> {
  process.stdout.write(`${label}… `);
  const done = await sandbox.runCommand({
    cmd: "bash",
    args: ["-euo", "pipefail", "-c", script],
    sudo,
  });
  const out = (await done.output("both")).trim();
  if (done.exitCode !== 0) {
    console.log("failed");
    throw new Error(`${label} failed:\n${out.slice(-2000)}`);
  }
  console.log("done");
  return out;
}

const sandbox = await Sandbox.create({
  ...credentials,
  timeout: 30 * 60_000,
  resources: { vcpus: 2 },
  tags: { app: "devstation", role: "base" },
});

try {
  await step(
    sandbox,
    `Installing Foundry ${FOUNDRY}`,
    [
      "cd /tmp",
      `curl -fsSL -o foundry.tar.gz ${FOUNDRY_URL}`,
      `echo "${FOUNDRY_SHA256}  foundry.tar.gz" | sha256sum -c -`,
      "tar -xzf foundry.tar.gz -C /usr/local/bin forge cast anvil chisel",
      "rm foundry.tar.gz",
    ].join("\n"),
    true,
  );

  // Where the screenshot tool looks (src/lib/agent/screenshot.ts), with its
  // marker file, so it finds both and skips its own install.
  await step(
    sandbox,
    `Installing Playwright ${PLAYWRIGHT_VERSION}`,
    `mkdir -p "$HOME/.devstation-tools" && npm install --prefix "$HOME/.devstation-tools" --no-audit --no-fund --loglevel=error playwright@${PLAYWRIGHT_VERSION}`,
  );
  // Playwright has no Ubuntu 26.04 build yet; its 24.04 build runs there.
  // The system libraries need root, whose HOME is elsewhere: name the folder.
  const home = (
    await sandbox.runCommand("sh", ["-c", 'printf %s "$HOME"']).then((c) => c.stdout())
  ).trim();
  await step(
    sandbox,
    "Installing Chromium's system libraries",
    `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npx --prefix "${home}/.devstation-tools" playwright install-deps chromium`,
    true,
  );
  await step(
    sandbox,
    "Downloading Chromium",
    `export PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64
     npx --prefix "$HOME/.devstation-tools" playwright install chromium
     touch "$HOME/.devstation-tools/.chromium-${PLAYWRIGHT_VERSION}"`,
  );

  const forge = await step(sandbox, "Checking forge", "forge --version | head -1");
  await step(
    sandbox,
    "Checking Chromium",
    `cd /tmp && NODE_PATH="$HOME/.devstation-tools/node_modules" node -e '
       const { chromium } = require("playwright");
       (async () => {
         const b = await chromium.launch();
         const p = await b.newPage();
         await p.setContent("<h1>ok</h1>");
         if ((await p.textContent("h1")) !== "ok") process.exit(1);
         await b.close();
       })().catch((e) => { console.error(e); process.exit(1); });'`,
  );

  process.stdout.write("Saving the snapshot… ");
  const snapshot = await sandbox.snapshot({ expiration: 0 });
  console.log("done");
  console.log(`\n${forge}\nPlaywright ${PLAYWRIGHT_VERSION} with Chromium\n`);
  console.log(`SANDBOX_BASE_SNAPSHOT=${snapshot.snapshotId}`);
} catch (error) {
  await sandbox.stop().catch(() => undefined);
  console.error(String((error as Error)?.message ?? error));
  process.exit(1);
}
