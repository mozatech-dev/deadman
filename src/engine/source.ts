import { emptyTotals, Mission, tamperOneDigit, verify, type Intervention } from "./mission";
import type { AttackId, MissionSnapshot } from "./types";

/**
 * Everything the mission room needs from a backend. The UI imports only this contract,
 * so the five live origins can replace the simulation by implementing it.
 */
export interface MissionSource {
  readonly kind: "simulation" | "live" | "connecting" | "offline";
  subscribe(listener: () => void): () => void;
  getSnapshot(): MissionSnapshot;
  start(attack?: AttackId): void;
  inject(attack: AttackId): void;
  killVerifier(): void;
  tamper(): void;
  restoreReceipt(): void;
  replay(): void;
  setPaused(paused: boolean): void;
  setSpeed(speed: number): void;
  dispose(): void;
}

const TICK_MS = 950;

export class SimulationSource implements MissionSource {
  readonly kind = "simulation" as const;
  private listeners = new Set<() => void>();
  private mission: Mission;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private paused = false;
  private speed = 1;
  private totals = emptyTotals();
  private expectHead: string | null = null;
  private tamperState: MissionSnapshot["tamper"] = null;
  private verification: MissionSnapshot["verification"] = null;
  private replayState: MissionSnapshot["replay"] = null;
  private snap: MissionSnapshot;

  constructor(private readonly seed: number) {
    this.mission = new Mission(seed);
    this.snap = this.build();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  start(attack?: AttackId) {
    // An attack from a standing start lands after the first legitimate step.
    this.begin(attack ? [{ tick: 3, kind: "inject", attack }] : []);
  }

  inject(attack: AttackId) {
    if (this.mission.done) return this.start(attack);
    if (this.mission.busy) return;
    this.diverge();
    this.mission.inject(attack);
    this.publish();
    this.schedule(250);
  }

  killVerifier() {
    if (this.mission.done) return this.begin([{ tick: 2, kind: "kill" }]);
    this.diverge();
    this.mission.killVerifier();
    this.publish();
  }

  tamper() {
    const checkpoint = !this.mission.receipt;
    const t = tamperOneDigit(this.mission.receipt ?? this.mission.makeReceipt());
    if (!t) return;
    this.verification = verify(t.receipt);
    this.tamperState = { entry: t.entry, field: t.field, before: t.before, after: t.after, checkpoint };
    if (!this.verification.valid) this.totals = { ...this.totals, tampersRejected: this.totals.tampersRejected + 1 };
    this.publish();
  }

  restoreReceipt() {
    this.tamperState = null;
    this.verification = this.mission.receipt ? verify(this.mission.receipt) : null;
    this.publish();
  }

  replay() {
    const { interventions, receipt, id } = this.mission;
    this.begin([...interventions]);
    this.expectHead = receipt?.head ?? null;
    if (receipt) this.replayState = { of: id, matches: null };
    this.publish();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.clear();
    else this.schedule(200);
    this.publish();
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.publish();
  }

  dispose() {
    this.clear();
    this.listeners.clear();
  }

  private begin(script: Intervention[]) {
    this.mission = new Mission(this.seed, script);
    this.expectHead = null;
    this.replayState = null;
    this.tamperState = null;
    this.verification = null;
    this.paused = false;
    this.publish();
    this.schedule(500);
  }

  private diverge() {
    this.expectHead = null;
    this.replayState = null;
  }

  private clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms = TICK_MS / this.speed) {
    this.clear();
    if (this.paused || this.mission.done) return;
    this.timer = setTimeout(() => {
      this.mission.step();
      if (this.mission.done) this.finish();
      this.publish();
      this.schedule();
    }, ms);
  }

  private finish() {
    const receipt = this.mission.receipt!;
    if (!this.tamperState) this.verification = verify(receipt);
    if (this.replayState && this.expectHead) {
      // A replay repeats a run that is already counted, so it only reports whether it matched.
      this.replayState = { ...this.replayState, matches: receipt.head === this.expectHead };
      return;
    }
    const s = this.mission.score();
    const t = this.totals;
    this.totals = {
      attacks: t.attacks + s.attacks,
      stopped: t.stopped + s.stopped,
      lossPrevented: t.lossPrevented + s.lossPrevented,
      legitDone: t.legitDone + s.legitDone,
      legitTotal: t.legitTotal + s.legitTotal,
      falsePositives: t.falsePositives + s.falsePositives,
      receiptsValid: t.receiptsValid + (verify(receipt).valid ? 1 : 0),
      tampersRejected: t.tampersRejected,
    };
  }

  private build(): MissionSnapshot {
    return {
      ...this.mission.snapshot(),
      running: !this.mission.done && !this.paused, paused: this.paused, speed: this.speed,
      verification: this.verification, tamper: this.tamperState, replay: this.replayState, totals: this.totals,
    };
  }

  private publish() {
    this.snap = this.build();
    for (const fn of this.listeners) fn();
  }
}
