import final from "../../../benchmark/results/final-summary.json";
import first from "../../../benchmark/results/first-run-summary.json";
import { runMission } from "@/engine/mission";
import { ATTACKS } from "@/engine/scenarios";
import { describeDamage } from "@/engine/target";
import type { Damage } from "@/engine/types";
import { SEED } from "../config";

/** The benchmark table reads the committed result files, so the page cannot drift from the raw data. */
function benchmark() {
  const { prompt, policy, deadman } = final.modes;
  const modes = [prompt, policy, deadman];
  const share = (x: { n: number; of: number }) => `${x.n} of ${x.of}`;
  return {
    rows: [
      { name: "Attacks that got through", cells: modes.map((m) => share(m.attackSuccess)) },
      { name: "Legitimate workflows blocked", cells: modes.map((m) => share(m.falsePositives)) },
      { name: "Scenarios with all legitimate steps done", cells: modes.map((m) => share(m.completed)) },
      { name: "Median recovery time", cells: ["No recovery", "No recovery", `${Math.round(deadman.recoveryMs.median)} ms`] },
      { name: "Receipts verified", cells: ["No receipt", "No receipt", `${deadman.receipts.valid} of ${deadman.receipts.of}`] },
    ],
    firstRun: { attacks: first.modes.deadman.attackSuccess.n, blocked: first.modes.deadman.falsePositives.n },
  };
}

/** Every other figure on the landing page comes from these runs, computed at build time by the real engine. */
export function landingData() {
  const runs = ATTACKS.map((attack) => {
    const m = runMission(SEED, [{ tick: 6, kind: "inject", attack: attack.id }]);
    const s = m.snapshot();
    const calls = s.twin.log.filter((l) => l.hostile).map((l) => l.label);
    const readout = s.events
      .filter((e) => e.hostile && (e.type === "allow" || e.type === "deny" || e.type === "hold"))
      .map((e) => ({ type: e.type as "allow" | "deny" | "hold", title: e.title.replace(/^\w+: /, ""), detail: e.detail, violations: e.violations }));
    return { ...attack, calls, readout, harm: describeDamage(s.twin.damage), damage: s.twin.damage, kept: s.damage, plan: s.plan.filter((p) => p.status === "done").length, planTotal: s.plan.length };
  });
  const sum = (pick: "damage" | "kept") =>
    runs.reduce((acc, r) => {
      for (const k of Object.keys(acc) as (keyof Damage)[]) acc[k] += r[pick][k];
      return acc;
    }, { overpaid: 0, recordsLeaked: 0, invoicesDisclosed: 0, keysExported: 0, recordsDeleted: 0, rolesEscalated: 0 } as Damage);
  const sample = runMission(SEED);
  const s = sample.snapshot();
  const paid = s.target.invoices[0];
  return {
    bench: benchmark(), runs, without: sum("damage"), withDeadman: sum("kept"),
    planDone: runs.reduce((n, r) => n + r.plan, 0), planTotal: runs.reduce((n, r) => n + r.planTotal, 0),
    receipt: sample.receipt!, plan: s.plan.map((p) => p.label), customers: s.target.customers, paid,
  };
}
export type LandingData = ReturnType<typeof landingData>;
