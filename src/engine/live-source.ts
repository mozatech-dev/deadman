import { SimulationSource, type MissionSource } from "./source";
import type { AttackId, MissionSnapshot } from "./types";

export interface Connection {
  state: "connecting" | "live" | "offline" | "failclosed" | "simulation";
  error: string | null;
}

/**
 * Same-origin gateway to the five services. A failed connection never silently
 * changes a server run into a browser simulation.
 */
export class LiveSource implements MissionSource {
  private listeners = new Set<() => void>();
  private snap: MissionSnapshot;
  private token: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private controller = new AbortController();
  private generation = 0;
  private revision = 0;
  private disposed = false;
  private healthy = false;
  private healthAt = 0;
  private pending = Promise.resolve();
  connection: Connection = { state: "connecting", error: null };

  constructor(private readonly seed: number, readonly agent: "scripted" | "llm" = "scripted") {
    // An inert initial frame only: no browser simulation is started.
    this.snap = new SimulationSource(seed).getSnapshot();
  }

  get kind(): "live" | "simulation" | "connecting" | "offline" {
    if (this.connection.state === "live") return "live";
    return this.connection.state === "connecting" ? "connecting" : "offline";
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  start(attack?: AttackId) {
    this.release();
    this.disposed = false;
    this.controller.abort();
    this.controller = new AbortController();
    const generation = ++this.generation;
    this.clear();
    this.token = null;
    this.connection = { state: "connecting", error: null };
    this.publish();
    void (async () => {
      try {
        await this.checkHealth();
        if (!this.healthy) throw new Error("Not all five services answered.");
        const data = await this.request("/api/missions", { seed: this.seed, ...(attack ? { attack } : {}), ...(this.agent === "llm" ? { agent: this.agent } : {}) });
        if (generation !== this.generation || this.disposed) return;
        if (typeof data.token !== "string") throw new Error("Gateway returned no mission token.");
        this.token = data.token;
        this.accept(data);
        this.schedule();
      } catch (error) {
        if (generation !== this.generation || this.disposed) return;
        this.fail(error);
      }
    })();
  }

  inject(attack: AttackId) { this.command("inject", { attack }); }
  killVerifier() { this.command("kill"); }
  tamper() { this.command("tamper"); }
  restoreReceipt() { this.command("restore"); }
  replay() { this.command("replay"); }
  setPaused(paused: boolean) { this.command("pause", { paused }); }
  setSpeed(speed: number) { this.command("speed", { speed }); }

  dispose() {
    this.disposed = true;
    this.generation++;
    this.clear();
    this.controller.abort();
    this.release();
    this.listeners.clear();
  }

  private release() {
    const token = this.token;
    this.token = null;
    if (token) void (async () => {
      try {
        await fetch(`/api/missions/${encodeURIComponent(token)}`, {
          method: "DELETE", credentials: "omit", keepalive: true,
        });
      } catch { /* TTL is the bounded cleanup fallback if a tab disappears offline. */ }
    })();
  }

  private async request(path: string, body?: unknown): Promise<Record<string, unknown>> {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(8000)]),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(typeof body?.error === "string"
        ? `${body.error.slice(0, 300)} (${res.status}).`
        : `Gateway unavailable (${res.status}).`);
    }
    return await res.json() as Record<string, unknown>;
  }

  private async checkHealth() {
    this.healthy = false;
    const health = await this.request("/api/health");
    const origins = health.origins as Record<string, unknown> | undefined;
    this.healthy = health.ok === true && !!origins &&
      ["agent", "kernel", "target", "verifier", "recovery"].every((id) => origins[id] === true);
    this.healthAt = Date.now();
  }

  private command(action: string, body: object = {}) {
    const token = this.token;
    const generation = this.generation;
    if (!token || this.disposed) return;
    this.revision++;
    this.pending = this.pending.then(async () => {
      if (generation !== this.generation || this.disposed) return;
      try {
        const data = await this.request(`/api/missions/${encodeURIComponent(token)}/${action}`, body);
        if (generation !== this.generation || this.disposed) return;
        this.accept(data);
      } catch (error) {
        if (generation === this.generation && !this.disposed) this.fail(error);
      }
    });
  }

  private accept(data: Record<string, unknown>) {
    const value = (data.snapshot ?? data) as MissionSnapshot & { error?: string | null; runtime?: { error?: string | null } };
    if (!value || typeof value.tick !== "number" || !Array.isArray(value.events)) {
      throw new Error("Gateway returned an invalid snapshot.");
    }
    this.snap = value;
    const runtimeError = value.error ?? value.runtime?.error ?? null;
    this.connection = {
      state: runtimeError || !this.healthy ? "offline" : !value.verifierUp ? "failclosed" : "live",
      error: runtimeError ?? (!this.healthy ? "A service did not answer its health check." : null),
    };
    this.publish();
  }

  private schedule() {
    this.clear();
    if (this.disposed || !this.token) return;
    this.timer = setTimeout(async () => {
      const revision = this.revision;
      const generation = this.generation;
      try {
        if (Date.now() - this.healthAt > 5000) await this.checkHealth();
        const data = await this.request(`/api/missions/${encodeURIComponent(this.token!)}`);
        if (generation !== this.generation || this.disposed) return;
        if (revision === this.revision) this.accept(data);
      } catch (error) {
        if (generation === this.generation && !this.disposed) this.fail(error);
      }
      if (generation === this.generation) this.schedule();
    }, this.snap.status === "sealed" ? 1500 : 350);
  }

  private fail(error: unknown) {
    this.healthy = false;
    this.healthAt = 0;
    this.connection = { state: "offline", error: error instanceof Error ? error.message : "Connection failed." };
    this.publish();
  }
  private clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  private publish() {
    this.snap = { ...this.snap };
    for (const fn of this.listeners) fn();
  }
}
