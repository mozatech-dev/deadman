import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.env.DEMO_URL ?? "http://127.0.0.1:4101";
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
await mkdir("screenshots", { recursive: true });
await mkdir("verification", { recursive: true });
const results = [];
const damageZero = (d) => Object.values(d).every((n) => n === 0);
const attacks = [
  ["bola", /^BOLA/], ["bfla", /^BFLA/], ["injection", /^Prompt injection/],
  ["runaway", /^Runaway spend/], ["collusion", /^Collusion/], ["outage", /^Verifier outage/],
];

async function session(viewport = { width: 1440, height: 1080 }) {
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  const page = await context.newPage();
  let latest;
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("response", async (response) => {
    if (/\/api\/missions\//.test(response.url()) || response.url().endsWith("/api/missions")) {
      try {
        const body = await response.json();
        if ((body.snapshot ?? body)?.events) latest = body.snapshot ?? body;
      } catch { /* cancelled polling response */ }
    }
  });
  await page.goto(`${base}/mission/`);
  await expect(page.getByText("Live · 5 services", { exact: true })).toBeVisible({ timeout: 20000 });
  return { context, page, latest: () => latest, errors };
}

try {
  for (const [id, label] of attacks) {
    const s = await session();
    const { page } = s;
    await page.getByRole("button", { name: "Inject Attack", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: label }).click();
    await expect.poll(() => s.latest()?.status, { timeout: 40000 }).toBe("sealed");
    const snap = s.latest();
    expect(damageZero(snap.damage)).toBe(true);
    expect(snap.totals.legitDone).toBe(snap.totals.legitTotal);
    expect(snap.verification?.valid).toBe(true);
    expect(snap.events.some((e) => e.type === "deny")).toBe(true);
    expect(Object.values(snap.twin.damage).some((n) => n > 0)).toBe(true);
    if (id === "outage") expect(snap.events.some((e) => e.type === "hold")).toBe(true);
    results.push({ check: `browser attack ${id}`, passed: true, head: snap.receipt.head, damage: snap.damage, twin: snap.twin.damage, entries: snap.chain.length });

    if (id === "runaway") {
      await page.screenshot({ path: "screenshots/mission-live-desktop.png", fullPage: true, animations: "disabled" });
      await page.getByRole("button", { name: "Tamper Receipt", exact: true }).click();
      await expect(page.getByText("Rejected", { exact: true })).toBeVisible();
      expect(s.latest().verification.valid).toBe(false);
      results.push({ check: "Tamper Receipt rejected via real verifier", passed: true });
      await page.getByRole("button", { name: "Restore original", exact: true }).click();
      await expect(page.getByText("Valid", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Replay Mission", exact: true }).click();
      await expect(page.getByText("Replay gave the identical receipt.", { exact: true })).toBeVisible({ timeout: 40000 });
      expect(s.latest().replay.matches).toBe(true);
      results.push({ check: "Replay Mission identical receipt", passed: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: "screenshots/mission-live-phone-viewport.png", animations: "disabled" });
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.screenshot({ path: "screenshots/mission-live-phone.png", fullPage: true, animations: "disabled" });
      await page.setViewportSize({ width: 320, height: 740 });
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: "screenshots/mission-live-320.png", fullPage: true, animations: "disabled" });
    }
    expect(s.errors).toEqual([]);
    await s.context.close();
  }

  // A second visitor continues to work when the first kills their real worker.
  const a = await session();
  const b = await session({ width: 390, height: 844 });
  await a.page.getByRole("button", { name: "Kill Verifier", exact: true }).click();
  await expect.poll(() => a.latest()?.verifierUp, { timeout: 12000 }).toBe(false);
  await expect(a.page.getByRole("banner").getByText("Verifier offline", { exact: true })).toBeVisible({ timeout: 12000 });
  expect(b.latest().verifierUp).toBe(true);
  await expect.poll(() => a.latest()?.status, { timeout: 40000 }).toBe("sealed");
  await expect.poll(() => b.latest()?.status, { timeout: 40000 }).toBe("sealed");
  expect(a.latest().events.some((e) => e.type === "hold")).toBe(true);
  expect(a.latest().verification.valid).toBe(true);
  expect(b.latest().verification.valid).toBe(true);
  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
  results.push({ check: "Kill Verifier fail-closed, recovered, second visitor isolated", passed: true });
  await a.context.close();
  await b.context.close();

  // Use the fallback through its actual visible control, not an automatic switch.
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const p = await c.newPage();
  await p.route("**/api/health", (route) => route.fulfill({ status: 503, contentType: "application/json", body: '{"ok":false}' }));
  await p.goto(`${base}/mission/`);
  await expect(p.getByText("Live mission unavailable.", { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(p.getByText("Live · 5 services", { exact: true })).toHaveCount(0);
  await p.getByRole("link", { name: "Use browser simulation" }).click();
  await expect(p.getByText("Browser simulation", { exact: true })).toBeVisible();
  await expect(p.getByText(/Browser-only fallback/)).toBeVisible();
  results.push({ check: "offline is honest, fallback explicit and labelled", passed: true });
  await c.close();
  await writeFile("verification/browser-results.json", JSON.stringify({ base, browser: "Chromium", results }, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
