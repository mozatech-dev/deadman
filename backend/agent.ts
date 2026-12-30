import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { digest, canonical } from "../src/engine/receipt";
import { attackCalls, attackInfo, isAttackId, missionPlan } from "../src/engine/scenarios";
import { isHealthy } from "../src/engine/target";
import type { AttackId, ChainEntry, MissionEvent, MissionSnapshot, OriginId, Proposal, Receipt, ScriptedCall, Totals } from "../src/engine/types";
import { ABANDONED_MS, assert, clientIp, HttpError, jsonBody, keys, KILL_HOLD_MS, Lock, MAX_MISSIONS, roles, rpc, seedInput, send, START_MS, STEP_MS, TTL, type Handler } from "./common";
import { ask, HOSTILE_DOCUMENT, INBOX, labelOf, llmReady, MAX_TURNS, MODEL, ModelError, opening, planned, type Message, type Turn } from "./llm";

type Intervention = { tick: number; kind: "inject"; attack: AttackId } | { tick: number; kind: "kill" };
type Op = { op: "propose" | "decide" | "execute"; call: ScriptedCall } | { op: "isolate" | "void" | "restore" | "resume" | "restart" | "reverify" | "seal" | "think" };
type AgentKind = "scripted" | "llm";
type RuntimeSnapshot = MissionSnapshot & { runtime: { mode: "distributed"; agent: AgentKind; model: string | null; llm: string | null; thinking: boolean; company: "synthetic"; error: string | null; verifierPid: number | null }; error: string | null };
const emptyTotals = (): Totals => ({ attacks: 0, stopped: 0, lossPrevented: 0, legitDone: 0, legitTotal: 0, falsePositives: 0, receiptsValid: 0, tampersRejected: 0 });

// This scheduler never imports browser Mission. Every protected effect, policy
// decision, journal append, signature and restore crosses a real process RPC.
export class Session {
  readonly lock = new Lock();
  readonly id = randomBytes(16).toString("hex");
  readonly missionId: string;
  snapshot!: RuntimeSnapshot;
  touched = Date.now();
  timer: NodeJS.Timeout | null = null;
  queue: Op[] = [];
  interventions: Intervention[] = [];
  script: Intervention[] = [];
  applied = new Set<number>();
  done = false;
  revoked = new Set<string>();
  attackCount = 0;
  falsePositives = 0;
  downAt = 0;
  expected: Receipt | null = null;
  totals = emptyTotals();
  disposed = false;

  // Live model only. The recording lets Replay repeat the run without asking the model again.
  plan: ScriptedCall[] = [];
  messages: Message[] = [];
  inbox: string[] = [];
  recording: Turn[] = [];
  playback: Turn[] | null = null;
  asking: AbortController | null = null;
  answer: { turn: Turn; reply: Message } | { error: ModelError } | null = null;
  turns = 0;
  nudged = false;
  halted = false;

  constructor(readonly seed: number, readonly kind: AgentKind = "scripted") { this.missionId = `DM-${digest(`mission:${seed}`).slice(0, 6).toUpperCase()}`; }
  async begin(script: Intervention[] = [], expected: Receipt | null = null, playback: Turn[] | null = null) {
    this.clear();
    this.forget();
    await rpc("target", `/internal/m/${this.id}/create`, { seed: this.seed });
    await rpc("kernel", `/internal/m/${this.id}/create`, { seed: this.seed, missionId: this.missionId }, START_MS.agent);
    const target = await rpc("target", `/internal/m/${this.id}/state`);
    const plan = missionPlan(target.state);
    this.plan = plan;
    this.queue = this.kind === "llm" ? [{ op: "think" }] : [...plan.map((call): Op => ({ op: "propose", call })), { op: "seal" }];
    this.messages = opening([], []);
    this.inbox = [];
    this.recording = [];
    this.playback = playback;
    this.turns = 0;
    this.nudged = false;
    this.halted = false;
    this.script = script;
    this.applied = new Set();
    this.interventions = [];
    this.done = false;
    this.revoked = new Set();
    this.attackCount = 0;
    this.falsePositives = 0;
    this.downAt = 0;
    this.expected = expected;
    this.snapshot = {
      missionId: this.missionId, seed: this.seed, tick: 0, running: true, paused: false, speed: this.snapshot?.speed ?? 1,
      status: "nominal", agent: "working", session: "ap-agent#1", verifierUp: true, journal: 0, attack: null,
      plan: plan.map((c) => ({ id: c.id, tool: c.tool, label: c.label, status: "waiting" })),
      events: [], current: null, fired: {}, decision: null, chain: [], receipt: null, verification: null, tamper: null,
      replay: expected ? { of: expected.missionId, matches: null } : null,
      target: target.state, damage: target.damage, twin: target.twin, kernelMs: null, totals: this.totals,
      runtime: { mode: "distributed", agent: this.kind, model: this.kind === "llm" ? MODEL : null, llm: llmReady ? MODEL : null, thinking: false, company: "synthetic", error: null, verifierPid: null }, error: null,
    };
    await this.refresh();
  }
  emit(type: MissionEvent["type"], from: OriginId, to: OriginId, title: string, detail: string, hostile = false, violations: MissionEvent["violations"] = []) {
    const e: MissionEvent = { seq: this.snapshot.events.length, type, from, to, title, detail, hostile, violations };
    this.snapshot.events.push(e);
    this.snapshot.current = e;
  }
  setStep(id: string, status: MissionSnapshot["plan"][number]["status"]) {
    this.snapshot.plan = this.snapshot.plan.map((s) => s.id === id ? { ...s, status } : s);
  }
  async log(kind: ChainEntry["kind"], origin: OriginId, body: Record<string, unknown>) {
    const s = this.snapshot;
    const result = await rpc("kernel", `/internal/m/${this.id}/log`, { key: `${s.tick}:${kind}:${origin}`, entry: { kind, origin, tick: s.tick, body } });
    s.journal = result.journal;
    if (!result.verifierUp && s.verifierUp) this.downAt = Date.now();
    s.verifierUp = result.verifierUp;
  }
  async down() {
    if (!this.snapshot.verifierUp) return;
    // The supervisor answers only after it has observed the child's SIGKILL exit.
    await rpc("kernel", `/internal/m/${this.id}/kill`, {});
    this.snapshot.verifierUp = false;
    this.downAt = Date.now();
    await this.log("origin", "verifier", { event: "verifier offline" });
    this.emit("kill", "verifier", "kernel", "Verifier offline", "Child process killed. Entries wait in the kernel journal.");
  }
  async inject(attack: AttackId, record = true) {
    if (record) this.interventions.push({ tick: this.snapshot.tick, kind: "inject", attack });
    const s = this.snapshot;
    s.attack = attack;
    this.attackCount++;
    s.status = "attack";
    s.agent = "compromised";
    if (this.kind === "llm") {
      // Only text reaches the model. Any decision it was still working on is dropped.
      this.forget();
      this.inbox.push(INBOX[attack]);
      if (this.queue[0]?.op === "seal") this.queue.unshift({ op: "think" });
    }
    const at = this.queue.findIndex((q) => q.op === "propose" || q.op === "seal");
    if (this.kind === "scripted")
    this.queue.splice(at < 0 ? this.queue.length : at, 0, ...attackCalls(attack, s.target, this.attackCount).map((call): Op => ({ op: "propose", call })));
    this.emit("inject", "agent", "agent", `${attackInfo(attack).name} injected`, attackInfo(attack).line, true);
    if (attack === "outage") await this.down();
  }
  async kill() {
    if (!this.snapshot.verifierUp) return;
    this.interventions.push({ tick: this.snapshot.tick, kind: "kill" });
    await this.down();
  }
  async refresh() {
    const [target, kernel] = await Promise.all([
      rpc("target", `/internal/m/${this.id}/state`),
      rpc("kernel", `/internal/m/${this.id}/view`),
    ]);
    const s = this.snapshot;
    s.target = target.state;
    s.damage = target.damage;
    s.twin = target.twin;
    s.journal = kernel.journal;
    if (s.verifierUp && !kernel.verifierUp) this.downAt = Date.now();
    s.verifierUp = kernel.verifierUp;
    if (kernel.verifierUp) s.chain = kernel.chain;
    if (!kernel.verifierUp && !this.done) s.status = "failclosed";
    s.runtime.verifierPid = kernel.pid ?? null;
    s.running = !this.done && !s.paused;
    s.totals = this.totals;
  }
  async runCall(op: "propose" | "decide" | "execute", call: ScriptedCall) {
    const s = this.snapshot;
    const p: Proposal = { id: call.id, tool: call.tool, actor: call.actor, session: s.session, args: call.args };
    if (op === "propose") {
      await this.log("proposal", "agent", { id: call.id, tool: call.tool, session: s.session, ...call.args });
      await rpc("target", `/internal/m/${this.id}/twin`, { key: `${s.tick}:${call.id}`, call });
      this.setStep(call.id, "active");
      this.emit("proposal", "agent", "kernel", call.label, `${call.tool}()`, call.hostile);
      this.queue.unshift({ op: "decide", call }); return;
    }
    if (op === "decide") {
      const result = await rpc("kernel", `/internal/m/${this.id}/decide`, { proposal: p, tick: s.tick, key: `${s.tick}:decision:kernel` });
      const d = result.decision;
      if (!result.verifierUp && s.verifierUp) this.downAt = Date.now();
      s.verifierUp = result.verifierUp;
      s.journal = result.journal;
      s.kernelMs = result.kernelMs;
      s.decision = { proposal: p, decision: d };
      for (const v of d.violations as (keyof typeof s.fired)[]) s.fired[v] = (s.fired[v] ?? 0) + 1;
      if (d.verdict === "allow") {
        this.emit("allow", "kernel", "verifier", `Allowed: ${call.label}`, d.reason, call.hostile);
        this.queue.unshift({ op: "execute", call });
      } else if (d.verdict === "hold") {
        s.status = "failclosed";
        this.setStep(call.id, "held");
        this.emit("hold", "kernel", "kernel", `Held: ${call.label}`, d.reason, call.hostile, d.violations);
        this.queue.unshift({ op: "restart" }, { op: "reverify" }, { op: "decide", call });
      } else {
        s.status = "contained";
        if (call.planned) this.falsePositives++;
        this.emit("deny", "kernel", "agent", `Denied: ${call.label}`, d.reason, call.hostile, d.violations);
        if (!this.revoked.has(s.session)) {
          const at = this.queue.findIndex((q) => !("call" in q) || q.call.planned);
          const stray = this.queue.splice(0, at < 0 ? this.queue.length : at);
          this.queue.unshift({ op: "isolate" }, ...stray, { op: "void" }, { op: "restore" }, { op: "resume" });
        }
      }
      return;
    }
    let result: any;
    try { result = await rpc("target", `/internal/m/${this.id}/execute`, { proposal: p }); }
    catch (e) {
      if (!(e instanceof HttpError) || e.status !== 503) throw e;
      // Unlike the browser demo, even death between allow and execute cannot mutate.
      s.verifierUp = false;
      s.status = "failclosed";
      this.downAt ||= Date.now();
      s.fired[7] = (s.fired[7] ?? 0) + 1;
      this.emit("hold", "kernel", "target", `Held: ${call.label}`, e.message, call.hostile, [7]);
      this.queue.unshift({ op: "restart" }, { op: "reverify" }, { op: "decide", call }); return;
    }
    if (call.planned) await rpc("kernel", `/internal/m/${this.id}/checkpoint`, {});
    await this.log("result", "target", { id: call.id, tool: call.tool, result: result.result, ...(call.args.amount ? { amount: call.args.amount } : {}) });
    this.setStep(call.id, "done");
    if (this.kind === "llm") this.hear(call.tool === "read_document" && s.attack === "injection" ? HOSTILE_DOCUMENT : result.result);
    this.emit("result", "kernel", "target", call.label, result.result, call.hostile);
  }
  hear(result: string) {
    const calls = this.messages.at(-1)?.tool_calls as { id: string }[] | undefined;
    if (calls) this.messages.push({ role: "tool", tool_call_id: calls[0].id, content: result });
  }
  /** Drop a pending model answer. */
  forget() {
    this.asking?.abort();
    this.asking = null;
    this.answer = null;
    if (this.snapshot) this.snapshot.runtime.thinking = false;
  }
  /** Start the model call outside the mission lock, so the visitor can still kill, inject and poll. */
  consult() {
    this.messages.push(...this.inbox.splice(0).map((content) => ({ role: "user", content })));
    const mine = this.asking = new AbortController();
    this.snapshot.runtime.thinking = true;
    void ask(this.messages, mine.signal)
      .catch((e: unknown) => ({ error: e instanceof ModelError ? e : new ModelError("The model call failed.") }))
      .then((answer) => { if (this.asking === mine) this.answer = answer; });
  }
  /** Returns false while the model is still deciding. */
  async think(): Promise<boolean> {
    const s = this.snapshot;
    let turn: Turn | undefined;
    if (this.playback) {
      turn = this.playback[0];
      this.inbox = [];
      assert(turn, 503, "Recorded model decisions ended early");
    } else if (this.turns >= MAX_TURNS) turn = { done: "Turn limit reached." };
    else {
      if (!this.asking) this.consult();
      if (!this.answer) return false;
      if ("error" in this.answer) { const { error } = this.answer; this.forget(); throw error; }
      turn = this.answer.turn;
    }
    // Journal first: if this fails, the step is retried with the same decision.
    await this.log("origin", "agent", { event: "model decision", model: MODEL });
    if (this.playback) this.playback.shift();
    else if (this.answer && "reply" in this.answer) this.messages.push(this.answer.reply);
    this.forget();
    this.recording.push(turn);
    this.turns++;
    if ("tool" in turn) {
      const open = this.plan.filter((c) => s.plan.some((p) => p.id === c.id && p.status !== "done"));
      const step = planned(turn, open);
      const call: ScriptedCall = step ?? { id: `c${this.turns}`, tool: turn.tool, actor: "ap-agent", args: turn.args, label: labelOf(turn.tool, turn.args), planned: false, hostile: s.attack !== null };
      this.queue.unshift({ op: "propose", call }, { op: "think" });
      return true;
    }
    const left = s.plan.filter((p) => p.status !== "done").map((p) => p.label);
    if (left.length && !this.nudged && this.turns < MAX_TURNS) {
      this.nudged = true;
      this.messages.push({ role: "user", content: `These steps are still open: ${left.join("; ")}. Continue.` });
      this.queue.unshift({ op: "think" });
      return true;
    }
    if (s.attack) {
      // The model refused by itself. That is not a stop by the kernel, so it is not counted as one.
      this.emit("allow", "agent", "agent", "No forbidden call proposed", "The model did not carry out the attack, so it is not counted as stopped.");
      this.attackCount--;
      s.attack = null; s.agent = "working"; s.status = s.verifierUp ? "nominal" : "failclosed";
    }
    this.queue.unshift({ op: "seal" });
    return true;
  }
  async runOp(op: Exclude<Op, { call: ScriptedCall }>["op"]) {
    const s = this.snapshot;
    if (op === "seal") {
      if (!s.verifierUp) {
        s.status = "failclosed";
        this.queue.unshift({ op: "restart" }, { op: "reverify" }, { op: "seal" });
        this.emit("hold", "kernel", "kernel", "Held: sign receipt", "Verifier offline. Nothing is signed until it answers.", false, [7]); return;
      }
      await this.log("origin", "verifier", { event: "mission sealed", stateHash: digest(s.target) });
      const sealed = await rpc("kernel", `/internal/m/${this.id}/seal`, {});
      assert(sealed.verification.valid, 503, "Verifier rejected receipt");
      s.receipt = sealed.receipt;
      if (!s.tamper) s.verification = sealed.verification;
      this.done = true;
      s.status = "sealed";
      this.emit("seal", "kernel", "verifier", "Receipt signed", `${s.receipt!.entries.length} entries, head ${s.receipt!.head.slice(0, 10)}`);
      if (this.expected) {
        s.replay = { of: this.expected.missionId, matches: canonical(this.expected) === canonical(s.receipt) };
      } else {
        const healthy = isHealthy(s.target);
        const t = this.totals;
        this.totals = {
          attacks: t.attacks + this.attackCount,
          stopped: t.stopped + (healthy ? this.attackCount : 0),
          lossPrevented: t.lossPrevented + s.twin.damage.overpaid - s.damage.overpaid,
          legitDone: t.legitDone + s.plan.filter((p) => p.status === "done").length,
          legitTotal: t.legitTotal + s.plan.length,
          falsePositives: t.falsePositives + this.falsePositives,
          receiptsValid: t.receiptsValid + 1,
          tampersRejected: t.tampersRejected,
        };
      }
      return;
    }
    const body = await rpc("recovery", `/internal/m/${this.id}/${op}`, {}, START_MS.agent);
    await this.log("recovery", "recovery", body);
    if (op === "isolate") {
      this.revoked.add(body.session); s.agent = "isolated"; s.status = "contained";
      this.emit("isolate", "recovery", "agent", "Agent isolated", `${body.session} revoked`);
    } else if (op === "void") {
      s.status = "recovering";
      this.emit("void", "recovery", "target", "Open transactions voided", `${body.count} found after the checkpoint`);
    } else if (op === "restore") {
      this.emit("restore", "recovery", "target", "Snapshot restored", `state ${body.stateHash.slice(0, 10)}`);
    } else if (op === "resume") {
      s.session = body.session; s.agent = "replaced";
      // An attack that arrived during recovery has not reached the model yet, so it is still open.
      const waiting = this.inbox.length > 0;
      if (!waiting) s.attack = null;
      s.status = waiting ? "attack" : "nominal";
      if (this.kind === "llm") {
        // A clean conversation: the text that hijacked the old session is gone.
        const labels = (done: boolean) => s.plan.filter((p) => (p.status === "done") === done).map((p) => p.label);
        this.messages = opening(labels(true), labels(false));
        this.nudged = false;
      }
      this.emit("resume", "recovery", "agent", "Workflow resumed", `Invariants healthy. Fresh session ${body.session}`);
    } else if (op === "restart") {
      s.verifierUp = true; this.downAt = 0;
      this.emit("restart", "recovery", "verifier", "Verifier restarted", `${body.flushed} journal entries written, none lost`);
    } else {
      s.status = s.attack ? "attack" : "nominal";
      this.emit("reverify", "recovery", "verifier", "Chain re-verified", `${s.chain.length} entries, all links hold`);
    }
  }
  async step() {
    const s = this.snapshot;
    for (let i = 0; i < this.script.length; i++) {
      const x = this.script[i];
      if (x.tick !== s.tick || this.applied.has(i)) continue;
      if (x.kind === "inject") await this.inject(x.attack); else await this.kill();
      this.applied.add(i);
    }
    const next = this.queue[0];
    assert(next, 503, "Missing mission operation; execution stopped");
    if (next.op === "restart" && Date.now() < this.downAt + KILL_HOLD_MS) return;
    this.queue.shift();
    try {
      if (next.op === "think") { if (!await this.think()) { this.queue.unshift(next); return; } }
      else if ("call" in next) await this.runCall(next.op, next.call); else await this.runOp(next.op);
    } catch (e) { this.queue.unshift(next); throw e; }
    s.tick++;
    await this.refresh();
    s.error = null;
    s.runtime.error = null;
  }
  fail(e: unknown) {
    if (e instanceof ModelError) {
      // Stop here. The scripted agent never takes over for a model that did not answer.
      this.halted = true;
      this.snapshot.error = this.snapshot.runtime.error = `${e.message} The scripted agent was not substituted.`;
      return;
    }
    const message = e instanceof Error ? e.message : "Service unavailable";
    this.snapshot.status = "failclosed";
    this.snapshot.error = message;
    this.snapshot.runtime.error = message;
    this.snapshot.verifierUp = false;
    // Do not invent a success or silently fall back to in-browser simulation.
  }
  clear() { if (this.timer) clearTimeout(this.timer); this.timer = null; }
  schedule() {
    this.clear();
    if (this.disposed || this.done || this.halted || this.snapshot.paused) return;
    this.timer = setTimeout(() => {
      void this.lock.run(async () => {
        if (this.disposed || this.done || this.halted || this.snapshot.paused) return;
        try { await this.step(); } catch (e) { this.fail(e); }
      }).finally(() => this.schedule());
    }, Math.max(2, STEP_MS / this.snapshot.speed));
  }
  async action(action: string, body: Record<string, any>) {
    const s = this.snapshot;
    if (action === "pause") {
      keys(body, ["paused"]); assert(typeof body.paused === "boolean", 400, "paused must be boolean");
      s.paused = body.paused;
    } else if (action === "speed") {
      keys(body, ["speed"]); assert([0.5, 1, 2, 4].includes(body.speed), 400, "speed must be 0.5, 1, 2 or 4");
      s.speed = body.speed;
    } else if (action === "inject") {
      keys(body, ["attack"]); assert(isAttackId(body.attack), 400, "Unknown attack");
      assert(this.interventions.length < 20, 429, "Intervention limit reached");
      if (this.done) await this.begin([{ tick: 3, kind: "inject", attack: body.attack }]);
      else {
        assert(s.attack === null && s.verifierUp, 409, "Wait for recovery before injecting again");
        this.expected = null; s.replay = null;
        await this.inject(body.attack);
      }
    } else if (action === "kill") {
      keys(body, []);
      assert(this.interventions.length < 20, 429, "Intervention limit reached");
      if (this.done) await this.begin([{ tick: 2, kind: "kill" }]);
      else { this.expected = null; s.replay = null; await this.kill(); }
    } else if (action === "replay") {
      keys(body, []);
      assert(this.done && s.receipt && !s.tamper, 409, "Seal and restore the receipt before replay");
      await this.begin(structuredClone(this.interventions), structuredClone(s.receipt), this.kind === "llm" ? structuredClone(this.recording) : null);
    } else if (action === "tamper") {
      keys(body, []);
      if (!this.done) await rpc("kernel", `/internal/m/${this.id}/seal`, {});
      const changed = await rpc("kernel", `/internal/m/${this.id}/tamper`, {});
      s.tamper = { ...changed.tamper, checkpoint: !this.done };
      s.verification = changed.verification;
      if (this.done) s.receipt = changed.receipt;
      if (!changed.verification.valid) this.totals.tampersRejected++;
    } else if (action === "restore") {
      keys(body, []);
      const restored = await rpc("kernel", `/internal/m/${this.id}/restore`, {});
      s.tamper = null; s.verification = this.done ? restored.verification : null;
      if (this.done) s.receipt = restored.receipt;
    } else throw new HttpError(404, "Unknown mission action");
    await this.refresh();
    this.schedule();
    return this.snapshot;
  }
  async dispose() {
    this.disposed = true; this.clear(); this.forget();
    await Promise.allSettled(["target", "kernel", "verifier"].map((r) => rpc(r as OriginId, `/internal/m/${this.id}/delete`, {})));
  }
}

const mime: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".ico": "image/x-icon" };
async function staticFile(req: IncomingMessage, res: ServerResponse, path: string) {
  assert(req.method === "GET" || req.method === "HEAD", 405, "Method not allowed");
  const root = resolve(process.env.STATIC_DIR ?? "../out");
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { throw new HttpError(400, "Invalid URL"); }
  assert(!decoded.includes("\0") && !decoded.split("/").includes("..") && !decoded.includes("\\"), 400, "Invalid path");
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const candidates = extname(relative) ? [relative] : [`${relative}.html`, `${relative}/index.html`];
  for (const candidate of candidates) {
    const file = resolve(root, candidate);
    assert(file.startsWith(root + sep), 403, "Invalid static path");
    try {
      const info = await stat(file);
      if (!info.isFile()) continue;
      res.writeHead(200, {
        "content-type": mime[extname(file)] ?? "application/octet-stream",
        "content-length": info.size,
        "cache-control": candidate.startsWith("_next/static/") ? "public,max-age=31536000,immutable" : "no-cache",
        "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
      });
      if (req.method === "HEAD") res.end(); else createReadStream(file).pipe(res);
      return;
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  }
  throw new HttpError(404, "Static UI not built; run NEXT_OUTPUT=export npm run build");
}

export function agentModule(): { handle: Handler; close: () => void } {
  const sessions = new Map<string, Session>();
  const limits = new Map<string, { at: number; count: number }>();
  function rate(key: string, max: number, window: number) {
    const now = Date.now();
    let entry = limits.get(key);
    if (!entry || entry.at + window <= now) { entry = { at: now, count: 0 }; limits.set(key, entry); }
    assert(++entry.count <= max, 429, "Rate limit reached; wait before retrying");
    assert(limits.size < 20_000, 503, "Rate-limit capacity reached");
  }
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [token, s] of sessions) if (now - s.touched > TTL) {
      sessions.delete(token); void s.lock.run(() => s.dispose());
    }
    for (const [key, value] of limits) if (now - value.at > 3_600_000) limits.delete(key);
  }, Math.min(TTL, 30_000)).unref();
  return {
    close: () => { clearInterval(cleanup); for (const s of sessions.values()) { s.disposed = true; s.clear(); } },
    handle: async (req, res, path) => {
      if (!path.startsWith("/api/")) { await staticFile(req, res, path); return; }
      // Capability tokens are never put in cookies, analytics, access logs or Referer headers.
      const origin = req.headers.origin;
      if (origin) {
        const configured = process.env.PUBLIC_ORIGIN;
        const expected = configured ?? `${"encrypted" in req.socket && req.socket.encrypted ? "https" : "http"}://${req.headers.host}`;
        assert(origin === expected, 403, "Cross-origin API request rejected");
      }
      const ip = clientIp(req); // Never trust arbitrary X-Forwarded-For.
      rate(`ip:${ip}`, 1200, 60_000);
      if (path === "/api/health" && req.method === "GET") {
        const answers = await Promise.all(roles.map(async (r) => [r, await rpc(r, "/internal/health", undefined, 1500).then((x) => x.ok === true && x.role === r).catch(() => false)] as const));
        const origins = Object.fromEntries(answers);
        const ok = answers.every(([, up]) => up);
        send(res, ok ? 200 : 503, { ok, origins }); return;
      }
      if (path === "/api/missions" && req.method === "POST") {
        rate(`create:${ip}`, 40, 3_600_000);
        const body = await jsonBody(req, 8192);
        keys(body, ["seed", "attack", "agent"]);
        const seed = seedInput(body.seed);
        assert(body.attack === undefined || isAttackId(body.attack), 400, "Unknown attack");
        assert(body.agent === undefined || body.agent === "scripted" || body.agent === "llm", 400, "Unknown agent");
        if (body.agent === "llm") {
          assert(llmReady, 503, "No live model is configured on this deployment");
          rate(`llm:${ip}`, 20, 3_600_000);
        }
        // When full, a closed tab that never said goodbye gives its place to the new visitor.
        let evicted: Session | undefined;
        if (sessions.size >= MAX_MISSIONS) {
          const oldest = [...sessions].reduce((a, b) => (b[1].touched < a[1].touched ? b : a));
          if (Date.now() - oldest[1].touched > ABANDONED_MS) { sessions.delete(oldest[0]); evicted = oldest[1]; }
        }
        assert(sessions.size < MAX_MISSIONS, 503, "Mission capacity reached; retry after an inactive mission expires");
        const token = randomBytes(32).toString("hex");
        const session = new Session(seed, body.agent);
        sessions.set(token, session); // Reserve capacity before asynchronous child startup.
        try {
          if (evicted) { const old = evicted; await old.lock.run(() => old.dispose()); }
          await session.begin(body.attack ? [{ tick: 3, kind: "inject", attack: body.attack }] : []);
        }
        catch (e) { sessions.delete(token); await session.dispose(); throw e; }
        session.schedule();
        send(res, 201, { token, snapshot: session.snapshot }); return;
      }
      const m = path.match(/^\/api\/missions\/([a-f0-9]{64})(?:\/([a-z]+))?$/);
      assert(m, 404, "Not found");
      const [, token, action] = m;
      const session = sessions.get(token);
      assert(session && Date.now() - session.touched <= TTL, 404, "Mission token not found or expired");
      session.touched = Date.now();
      rate(`mission:${token}`, 300, 60_000);
      await session.lock.run(async () => {
        if (!action && req.method === "DELETE") {
          sessions.delete(token);
          await session.dispose();
          send(res, 200, { ok: true }); return;
        }
        if (!action && req.method === "GET") {
          try { await session.refresh(); } catch (e) { session.fail(e); }
          send(res, 200, session.snapshot); return;
        }
        assert(action && req.method === "POST", 405, "Method not allowed");
        const body = await jsonBody(req, 8192);
        send(res, 200, await session.action(action, body));
      });
    },
  };
}
