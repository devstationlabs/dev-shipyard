import { expect, test, type Page } from "@playwright/test";

// Browser smoke tests for the console with the Coding Agent inside it
// (/agent; formerly Roots at its own site).

const PAGES = ["/", "/agent", "/docs/coding-agent", "/docs/cli/install"];

/** Console errors and uncaught exceptions while `path` loads and settles. */
async function load(page: Page, path: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  const res = await page.goto(path, { waitUntil: "networkidle" });
  expect(res?.status(), path).toBe(200);
  await page.waitForTimeout(1000);
  return errors;
}

/** Errors from the outside world (explorers, RPCs, wallet SDKs) that a
 *  sandboxed CI runner cannot reach are not the app's fault; anything else is. */
const external = (e: string) =>
  /Failed to load resource|net::ERR_|ERR_NAME_NOT_RESOLVED|ERR_TUNNEL|walletconnect|reown|coinbase/i.test(
    e,
  );

for (const path of PAGES) {
  test(`${path} renders cleanly on desktop`, async ({ page }) => {
    const errors = (await load(page, path)).filter((e) => !external(e));
    expect(errors).toEqual([]);
  });
}

test("/agent has no sideways scroll on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, "/agent");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a same-origin POST reaches its route; a cross-site one does not", async ({ page }) => {
  await page.goto("/docs/coding-agent");
  const statuses = await page.evaluate(async () => {
    const own = await fetch("/api/agent/plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "claim" }),
    });
    return { own: own.status, ownBody: await own.text() };
  });
  // The route answers (no sign-in), not the cross-site guard.
  expect(statuses.own).toBe(401);
  expect(statuses.ownBody).toContain("no_grant");
});

test("cross-site POSTs are refused before any route runs", async ({ request }) => {
  const res = await request.post("/api/agent/session", {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    data: {},
  });
  expect(res.status()).toBe(403);
});

test("the Coding Agent opens at /agent, and its old console addresses lead there", async ({
  page,
}) => {
  const home = await page.goto("/agent", { waitUntil: "networkidle" });
  expect(home?.status()).toBe(200);
  // The greeting changes with the time of day and the visit; it always asks
  // a question above the box to describe the app in.
  await expect(page.locator("[data-agent-home] h1")).toContainText("?");
  await expect(page.getByPlaceholder(/Describe the app/)).toBeVisible();
  for (const path of ["/launchkit/coding-agent", "/launchkit/app-builder"]) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/agent\/?$/);
  }
});

test("the agent's cookie notice asks once, and the policy is there", async ({ page }) => {
  await page.goto("/agent", { waitUntil: "networkidle" });
  const notice = page.getByRole("dialog", { name: "Cookie preferences" });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Reject all" }).click();
  await expect(notice).toBeHidden();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("dialog", { name: "Cookie preferences" })).toBeHidden();
  const policy = await page.goto("/agent/cookies", { waitUntil: "domcontentloaded" });
  expect(policy?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Cookie policy" })).toBeVisible();
});

test("the console's own pages show no agent cookie notice", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByRole("dialog", { name: "Cookie preferences" })).toHaveCount(0);
});
