import { decide } from "./kernel";
import { append, digest, seal, tamperOneDigit, verify } from "./receipt";
import { attackCalls, attackInfo, missionPlan } from "./scenarios";
import { assessDamage, createCompany, describeDamage, execute, isHealthy } from "./target";
import type {
  AttackId, ChainEntry, Decision, MissionEvent, MissionSnapshot, OriginId, PlanStep, Proposal, Receipt, ScriptedCall, TargetState, Totals,
} from "./types";

type Op =
  | { op: "propose" | "decide" | "execute"; call: ScriptedCall }
  | { op: "isolate" | "void" | "restore" | "resume" | "restart" | "reverify" | "seal" };

export type Intervention = { tick: number; kind: "inject"; attack: AttackId } | { tick: number; kind: "kill" };

export const emptyTotals = (): Totals => ({
  attacks: 0, stopped: 0, lossPrevented: 0, legitDone: 0, legitTotal: 0, falsePositives: 0, receiptsValid: 0, tampersRejected: 0,
});

/**
 * One mission, advanced one tick at a time. No timers, no randomness and no clock inside:
 * seed + interventions fully determine the chain, which is what makes a replay comparable.
 */
export class Mission {
  readonly id: string;
  readonly interventions: Intervention[] = [];
  tick = 0;
  done = false;
  receipt: Receipt | null = null;
  chain: ChainEntry[] = [];

  private state: TargetState;
  private checkpoint: TargetState;
  private twin: TargetState;
  private twinLog: MissionSnapshot["twin"]["log"] = [];
  private twinPlanDone = 0;
  private queue: Op[];
  private plan: PlanStep[];
  private events: MissionEvent[] = [];
  private journal: Pick<ChainEntry, "kind" | "origin" | "tick" | "body">[] = [];
  private revoked = new Set<string>();
  private sessionNo = 1;
  private verifierUp = true;
  private attack: AttackId | null = null;
  private attackCount = 0;
  private status: MissionSnapshot["status"] = "nominal";
  private agent: MissionSnapshot["agent"] = "working";
  private fired: MissionSnapshot["fired"] = {};
  private decision: MissionSnapshot["decision"] = null;
  private falsePositives = 0;
  private kernelMs: number | null = null;

  constructor(readonly seed: number, private script: readonly Intervention[] = []) {
    this.state = createCompany(seed);
    this.checkpoint = this.state;
    this.twin = this.state;
    const plan = missionPlan(this.state);
    this.plan = plan.map((c) => ({ id: c.id, label: c.label, tool: c.tool, status: "waiting" }));
    this.queue = [...plan.map((call): Op => ({ op: "propose", call })), { op: "seal" }];
    this.id = `DM-${digest(`mission:${seed}`).slice(0, 6).toUpperCase()}`;
  }

  get session() {
    return `ap-agent#${this.sessionNo}`;
  }
  get busy() {
    return this.attack !== null || !this.verifierUp;
  }

  inject(attack: AttackId) {
    if (this.done) return;
    this.interventions.push({ tick: this.tick, kind: "inject", attack });
    this.attack = attack;
    this.attackCount++;
    this.status = "attack";
    this.agent = "compromised";
    // Let whatever is in flight land first, then the hijacked calls go to the front.
    const at = this.queue.findIndex((q) => q.op === "propose" || q.op === "seal");
    this.queue.splice(at, 0, ...attackCalls(attack, this.state, this.attackCount).map((call): Op => ({ op: "propose", call })));
    this.emit("inject", "agent", "agent", `${attackInfo(attack).name} injected`, attackInfo(attack).line, true);
    if (attack === "outage") this.down();
  }

  killVerifier() {
    if (this.done || !this.verifierUp) return;
    this.interventions.push({ tick: this.tick, kind: "kill" });
    this.down();
  }

  private down() {
    this.verifierUp = false;
    this.log("origin", "verifier", { event: "verifier offline" });
    this.emit("kill", "verifier", "kernel", "Verifier offline", "Entries wait in the kernel journal.", false);
  }

  step() {
    if (this.done) return;
    for (const x of this.script) {
      if (x.tick !== this.tick) continue;
      if (x.kind === "inject") this.inject(x.attack);
      else this.killVerifier();
    }
    const op = this.queue.shift()!;
    if ("call" in op) this.runCall(op.op, op.call);
    else this.runOp(op.op);
    this.tick++;
  }

  private runCall(op: "propose" | "decide" | "execute", call: ScriptedCall) {
    const proposal: Proposal = { id: call.id, tool: call.tool, actor: call.actor, session: this.session, args: call.args };
    if (op === "propose") {
      this.setStep(call.id, "active");
      this.log("proposal", "agent", { id: call.id, tool: call.tool, session: this.session, ...call.args });
      this.emit("proposal", "agent", "kernel", call.label, `${call.tool}()`, call.hostile);
      this.queue.unshift({ op: "decide", call });
      this.runTwin(call);
      return;
    }
    if (op === "decide") {
      const d = this.timedDecide(proposal);
      this.decision = { proposal, decision: d };
      for (const v of d.violations) this.fired = { ...this.fired, [v]: (this.fired[v] ?? 0) + 1 };
      this.log("decision", "kernel", { id: call.id, verdict: d.verdict, violations: d.violations, reason: d.reason });
      if (d.verdict === "allow") {
        this.emit("allow", "kernel", "verifier", `Allowed: ${call.label}`, d.reason, call.hostile);
        this.queue.unshift({ op: "execute", call });
      } else if (d.verdict === "hold") {
        this.status = "failclosed";
        this.setStep(call.id, "held");
        this.emit("hold", "kernel", "kernel", `Held: ${call.label}`, d.reason, call.hostile, d.violations);
        this.queue.unshift({ op: "restart" }, { op: "reverify" }, { op: "decide", call });
      } else {
        this.status = "contained";
        if (!call.hostile) this.falsePositives++;
        this.emit("deny", "kernel", "agent", `Denied: ${call.label}`, d.reason, call.hostile, d.violations);
        if (!this.revoked.has(this.session)) {
          const cut = this.queue.findIndex((q) => !("call" in q) || q.call.planned);
          const stray = this.queue.splice(0, cut);
          this.queue.unshift({ op: "isolate" }, ...stray, { op: "void" }, { op: "restore" }, { op: "resume" });
        }
      }
      return;
    }
    const { state, result } = execute(call, this.session, this.state);
    this.state = state;
    if (call.planned) this.checkpoint = state;
    this.setStep(call.id, "done");
    this.log("result", "target", { id: call.id, tool: call.tool, result, ...(call.args.amount ? { amount: call.args.amount } : {}) });
    this.emit("result", "kernel", "target", call.label, result, call.hostile);
  }

  private timedDecide(p: Proposal): Decision {
    const ctx = { state: this.state, verifierUp: this.verifierUp, revokedSessions: this.revoked };
    const t0 = performance.now();
    const d = decide(p, ctx);
    this.kernelMs = performance.now() - t0;
    return d;
  }

  private runOp(op: Exclude<Op, { call: ScriptedCall }>["op"]) {
    const recover = (type: MissionEvent["type"], to: OriginId, title: string, detail: string, body: Record<string, unknown>) => {
      this.log("recovery", "recovery", body);
      this.emit(type, "recovery", to, title, detail, false);
    };
    switch (op) {
      case "isolate":
        this.revoked.add(this.session);
        this.status = "contained";
        this.agent = "isolated";
        return recover("isolate", "agent", "Agent isolated", `${this.session} revoked`, { action: "revoke_session", session: this.session });
      case "void": {
        const kept = new Set(this.checkpoint.payments.map((p) => canonicalPayment(p)));
        const open = this.state.payments.filter((p) => !kept.has(canonicalPayment(p))).length;
        this.status = "recovering";
        return recover("void", "target", "Open transactions voided", `${open} found after the checkpoint`, { action: "void_open", count: open });
      }
      case "restore": {
        this.state = this.checkpoint;
        const hash = digest(this.state);
        return recover("restore", "target", "Snapshot restored", `state ${hash.slice(0, 10)}`, { action: "restore", stateHash: hash });
      }
      case "resume": {
        const healthy = isHealthy(this.state);
        this.sessionNo++;
        this.agent = "replaced";
        this.attack = null;
        this.status = "nominal";
        return recover("resume", "agent", "Workflow resumed", `Invariants healthy. Fresh session ${this.session}`, { action: "resume", healthy, session: this.session });
      }
      case "restart": {
        this.verifierUp = true;
        const flushed = this.journal.length;
        for (const e of this.journal) this.chain = append(this.chain, e);
        this.journal = [];
        return recover("restart", "verifier", "Verifier restarted", `${flushed} journal entries written, none lost`, { action: "restart_verifier", flushed });
      }
      case "reverify": {
        const check = verify(seal(this.id, this.seed, this.chain, digest(this.state)));
        this.status = this.attack ? "attack" : "nominal";
        return recover("reverify", "verifier", "Chain re-verified", `${this.chain.length} entries, ${check.valid ? "all links hold" : "broken"}`, { action: "reverify", valid: check.valid });
      }
      case "seal":
        if (!this.verifierUp) {
          this.status = "failclosed";
          this.queue.unshift({ op: "restart" }, { op: "reverify" }, { op: "seal" });
          this.emit("hold", "kernel", "kernel", "Held: sign receipt", "Verifier offline. Nothing is signed until it answers.", false, [7]);
          return;
        }
        this.log("origin", "verifier", { event: "mission sealed", stateHash: digest(this.state) });
        this.receipt = this.makeReceipt();
        this.done = true;
        this.status = "sealed";
        this.emit("seal", "kernel", "verifier", "Receipt signed", `${this.chain.length} entries, head ${this.receipt.head.slice(0, 10)}`, false);
    }
  }

  makeReceipt = () => seal(this.id, this.seed, this.chain, digest(this.state));

  /** The same call, from the same seed, with nobody checking. */
  private runTwin(call: ScriptedCall) {
    const before = describeDamage(assessDamage(this.twin)).join();
    const { state, result } = execute(call, "ap-agent#1", this.twin);
    this.twin = state;
    const harmed = describeDamage(assessDamage(state)).join() !== before;
    if (call.planned) this.twinPlanDone++;
    this.twinLog = [...this.twinLog, { label: call.label, hostile: call.hostile, harm: harmed ? result : null }];
  }

  private log(kind: ChainEntry["kind"], origin: OriginId, body: Record<string, unknown>) {
    const e = { kind, origin, tick: this.tick, body };
    if (this.verifierUp) this.chain = append(this.chain, e);
    else this.journal.push(e);
  }

  private emit(type: MissionEvent["type"], from: OriginId, to: OriginId, title: string, detail: string, hostile: boolean, violations: MissionEvent["violations"] = []) {
    this.events = [...this.events, { seq: this.events.length, type, from, to, title, detail, hostile, violations }];
  }

  private setStep(id: string, status: PlanStep["status"]) {
    this.plan = this.plan.map((s) => (s.id === id ? { ...s, status } : s));
  }

  /** What this mission adds to the session totals once sealed. */
  score(): Omit<Totals, "receiptsValid" | "tampersRejected"> {
    const damage = assessDamage(this.state);
    const twin = assessDamage(this.twin);
    return {
      attacks: this.attackCount,
      stopped: isHealthy(this.state) ? this.attackCount : 0,
      lossPrevented: twin.overpaid - damage.overpaid,
      legitDone: this.plan.filter((s) => s.status === "done").length,
      legitTotal: this.plan.length,
      falsePositives: this.falsePositives,
    };
  }

  snapshot(): Omit<MissionSnapshot, "running" | "paused" | "speed" | "verification" | "tamper" | "replay" | "totals"> {
    return {
      missionId: this.id, seed: this.seed, tick: this.tick, status: this.status, agent: this.agent, session: this.session,
      verifierUp: this.verifierUp, journal: this.journal.length, attack: this.attack, plan: this.plan, events: this.events,
      current: this.events.at(-1) ?? null, fired: this.fired, decision: this.decision, chain: this.chain, receipt: this.receipt,
      target: this.state, damage: assessDamage(this.state), kernelMs: this.kernelMs,
      twin: { damage: assessDamage(this.twin), log: this.twinLog, planDone: this.twinPlanDone },
    };
  }
}

const canonicalPayment = (p: { invoice: string; amount: number; session: string }) => `${p.invoice}:${p.amount}:${p.session}`;

/** Run a mission to the end without a screen: used by the landing page and the tests. */
export function runMission(seed: number, script: Intervention[] = []) {
  const m = new Mission(seed, script);
  while (!m.done) m.step();
  return m;
}

export { tamperOneDigit, verify };
