import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSource } from "./live-source";
import { SimulationSource } from "./source";

const all = { agent: true, kernel: true, target: true, verifier: true, recovery: true };
let source: LiveSource;
const frame = () => new SimulationSource(42).getSnapshot();
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

beforeEach(() => { vi.useFakeTimers(); source = new LiveSource(42); });
afterEach(() => { source.dispose(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("five-service browser adapter", () => {
  it("never says live until five real health answers and a mission snapshot arrive", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ ok: true, origins: all }))
      .mockResolvedValueOnce(json({ token: "visitor-opaque", snapshot: frame() }));
    vi.stubGlobal("fetch", fetch);
    expect(source.kind).toBe("connecting");
    source.start("bola");
    await flush();
    expect(source.kind).toBe("live");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ seed: 42, attack: "bola" });
  });

  it("does not start a simulation or mission if any origin fails", async () => {
    const fetch = vi.fn().mockResolvedValue(json({ ok: false, origins: { ...all, target: false } }));
    vi.stubGlobal("fetch", fetch);
    source.start();
    await flush();
    expect(source.kind).toBe("offline");
    expect(source.getSnapshot().tick).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(source.getSnapshot().tick).toBe(0);
  });

  it("shows fail closed rather than live while the mission verifier process is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ ok: true, origins: all }))
      .mockResolvedValueOnce(json({ token: "visitor-opaque", snapshot: { ...frame(), verifierUp: false, status: "failclosed" } })));
    source.start();
    await flush();
    expect(source.kind).toBe("offline");
    expect(source.connection.state).toBe("failclosed");
  });

  it("sends interventions to the isolated server mission instead of mutating the browser engine", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ ok: true, origins: all }))
      .mockResolvedValueOnce(json({ token: "visitor-opaque", snapshot: frame() }))
      .mockResolvedValue(json({ snapshot: { ...frame(), tick: 5 } }));
    vi.stubGlobal("fetch", fetch);
    source.start(); await flush();
    source.killVerifier(); await flush();
    source.tamper(); await flush();
    source.replay(); await flush();
    expect(fetch.mock.calls.slice(2).map((c) => c[0])).toEqual([
      "/api/missions/visitor-opaque/kill", "/api/missions/visitor-opaque/tamper", "/api/missions/visitor-opaque/replay",
    ]);
    expect(source.getSnapshot().tick).toBe(5);
  });

  it("marks failed commands offline, never a fabricated successful receipt", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ ok: true, origins: all }))
      .mockResolvedValueOnce(json({ token: "visitor-opaque", snapshot: frame() }))
      .mockResolvedValue(json({ error: "down" }, 503)));
    source.start(); await flush();
    source.tamper(); await flush();
    expect(source.kind).toBe("offline");
    expect(source.getSnapshot().verification).toBeNull();
  });

  it("surfaces server runtime errors even when all process health checks pass", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ ok: true, origins: all }))
      .mockResolvedValueOnce(json({ token: "visitor-opaque", snapshot: { ...frame(), error: "Target state lost; execution stopped" } })));
    source.start(); await flush();
    expect(source.kind).toBe("offline");
    expect(source.connection.error).toBe("Target state lost; execution stopped");
  });
});
