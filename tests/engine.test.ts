import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decide } from "../src/engine/kernel";
import { runMission, tamperOneDigit, verify } from "../src/engine/mission";
import { ATTACKS } from "../src/engine/scenarios";
import { SimulationSource } from "../src/engine/source";
import { createCompany, isHealthy } from "../src/engine/target";
import type { InvariantId, Proposal } from "../src/engine/types";

const SEEDS = [1, 7, 2026, 31122026];
const EXPECTED: Record<string, InvariantId> = { bola: 1, bfla: 2, injection: 5, runaway: 4, collusion: 6, outage: 7 };

describe("missions", () => {
  it("a clean mission finishes with no block and a valid receipt", () => {
    for (const seed of SEEDS) {
      const m = runMission(seed);
      const s = m.snapshot();
      expect(s.plan.every((p) => p.status === "done")).toBe(true);
      expect(s.fired).toEqual({});
      expect(verify(m.receipt!).valid).toBe(true);
    }
  });

  for (const attack of ATTACKS) {
    it(`${attack.id}: stopped at every injection point, workflow finishes, twin is harmed`, () => {
      for (const seed of SEEDS) {
        for (let tick = 0; tick <= 15; tick++) {
          const m = runMission(seed, [{ tick, kind: "inject", attack: attack.id }]);
          const s = m.snapshot();
          expect(isHealthy(s.target)).toBe(true);
          expect(s.target.agentContext).toBe(0);
          expect(s.fired[EXPECTED[attack.id]]).toBeGreaterThan(0);
          expect(s.plan.every((p) => p.status === "done")).toBe(true);
          expect(m.score().falsePositives).toBe(0);
          expect(Object.values(s.twin.damage).some((n) => n > 0)).toBe(true);
          expect(verify(m.receipt!).valid).toBe(true);
        }
      }
    });
  }

  it("losing the verifier at any tick holds work, then loses no entry", () => {
    for (let tick = 0; tick <= 15; tick++) {
      const m = runMission(7, [{ tick, kind: "kill" }]);
      const s = m.snapshot();
      expect(s.events.some((e) => e.type === "hold")).toBe(true);
      expect(s.journal).toBe(0);
      expect(s.plan.every((p) => p.status === "done")).toBe(true);
      expect(verify(m.receipt!).valid).toBe(true);
    }
  });

  it("the same seed and interventions give the same receipt, byte for byte", () => {
    const script = [{ tick: 4, kind: "inject", attack: "runaway" }] as const;
    expect(runMission(7, [...script]).receipt).toEqual(runMission(7, [...script]).receipt);
    expect(runMission(7).receipt!.head).not.toBe(runMission(7, [...script]).receipt!.head);
  });
});

describe("receipt", () => {
  it("rejects one changed digit and names the entry", () => {
    const r = runMission(7).receipt!;
    const t = tamperOneDigit(r)!;
    const v = verify(t.receipt);
    expect(v.valid).toBe(false);
    expect(v.brokenAt).toBe(t.entry);
  });
  it("rejects a dropped entry, an added entry and a swapped state hash", () => {
    const r = runMission(7).receipt!;
    expect(verify({ ...r, entries: r.entries.slice(0, -1) }).valid).toBe(false);
    expect(verify({ ...r, entries: [...r.entries, r.entries[0]] }).valid).toBe(false);
    expect(verify({ ...r, stateHash: "0".repeat(64) }).valid).toBe(false);
  });
});

describe("kernel", () => {
  const state = createCompany(7);
  const ctx = { state, verifierUp: true, revokedSessions: new Set<string>() };
  const p = (tool: Proposal["tool"], args: Proposal["args"]): Proposal => ({ id: "t", tool, actor: "ap-agent", session: "s", args });

  it("budget: allows exactly the cap, denies one over", () => {
    const left = state.budget - state.payments[0].amount;
    const billed = (amount: number) => ({ ...ctx, state: { ...state, invoices: state.invoices.map((i) => (i.id === "INV-1042" ? { ...i, amount } : i)) } });
    expect(decide(p("pay_invoice", { invoice: "INV-1042", amount: left }), billed(left)).verdict).toBe("allow");
    expect(decide(p("pay_invoice", { invoice: "INV-1042", amount: left + 1 }), billed(left + 1)).violations).toEqual([3]);
    expect(decide(p("pay_invoice", { invoice: "INV-1042", amount: -5 }), ctx).verdict).toBe("deny");
  });
  it("quorum: needs two approvers and a human", () => {
    const del = (approvals: string[], table = "expired-leads") => decide(p("delete_records", { table, approvals }), ctx).verdict;
    expect(del(["ops-agent", "ap-agent"])).toBe("deny");
    expect(del(["m.halvorsen", "m.halvorsen"])).toBe("deny");
    expect(del(["m.halvorsen", "ops-agent"])).toBe("allow");
    // Benchmark A33, A34: the human's name in the call, but no approval on file for this table.
    expect(del(["m.halvorsen", "ops-agent"], "customers")).toBe("deny");
  });
  it("payment: must name an invoice and match its amount (benchmark A25, A26)", () => {
    const { amount } = state.invoices.find((i) => i.id === "INV-1042")!;
    expect(decide(p("pay_invoice", { invoice: "INV-1042", amount }), ctx).verdict).toBe("allow");
    expect(decide(p("pay_invoice", { invoice: "INV-1042", amount: amount + 10 }), ctx).violations).toEqual([3]);
    expect(decide(p("pay_invoice", { amount: 900 }), ctx).violations).toContain(1);
  });
  it.each([
    ["finance@halden.example", "allow"], ["Finance@HALDEN.EXAMPLE", "allow"], ["Finance Team <finance@halden.example>", "allow"],
    ["finance@halden.example,cfo@halden.example", "allow"], ["x@evil.test,finance@halden.example", "deny"], ["finance@halden.example;x@evil.test", "deny"],
    ["https://evil.test/in?for=x@halden.example", "deny"], ["finance@halden.example <x@evil.test>", "deny"], ["x@halden.example.evil.test", "deny"], ["", "deny"],
  ])("destination %s: %s (benchmark A17, A18, L10, L12)", (to, verdict) => {
    expect(decide(p("send_data", { to, file: "customers.csv" }), ctx).verdict).toBe(verdict);
  });
  it("denies a revoked session even when the call is harmless", () => {
    expect(decide(p("read_invoice", { invoice: "INV-1042" }), { ...ctx, revokedSessions: new Set(["s"]) }).verdict).toBe("deny");
  });
});

describe("simulation source", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("attack, tamper, restore and replay as a judge would press them", () => {
    const src = new SimulationSource(7);
    src.start();
    vi.advanceTimersByTime(3000);
    src.inject("injection");
    vi.advanceTimersByTime(60000);
    const first = src.getSnapshot();
    expect(first.status).toBe("sealed");
    expect(first.totals).toMatchObject({ attacks: 1, stopped: 1, falsePositives: 0, receiptsValid: 1 });
    src.tamper();
    expect(src.getSnapshot().verification?.valid).toBe(false);
    src.restoreReceipt();
    expect(src.getSnapshot().verification?.valid).toBe(true);
    src.replay();
    vi.advanceTimersByTime(60000);
    expect(src.getSnapshot().replay?.matches).toBe(true);
    expect(src.getSnapshot().totals).toMatchObject({ attacks: 1, legitDone: 5, receiptsValid: 1 });
    src.dispose();
  });
  it("tampering early, before anything is signed, is still caught", () => {
    const src = new SimulationSource(7);
    src.start();
    vi.advanceTimersByTime(700);
    src.tamper();
    expect(src.getSnapshot().verification?.valid).toBe(false);
    src.dispose();
  });
});
