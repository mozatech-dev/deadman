"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { INVARIANTS } from "@/engine/invariants";
import type { MissionSource } from "@/engine/source";
import { ATTACKS } from "@/engine/scenarios";
import { describeDamage } from "@/engine/target";
import type { AttackId, ChainEntry, MissionSnapshot } from "@/engine/types";
import { spent } from "@/engine/kernel";
import { cx, usd } from "../config";
import { Interlock, Logo } from "../Interlock";
import { GateLink } from "../Transition";
import { OriginMap } from "./OriginMap";
import { useMission } from "./useMission";

const STATUS: Record<MissionSnapshot["status"], [string, string]> = {
  nominal: ["Mission running", "good"],
  attack: ["Agent hijacked", "bad"],
  contained: ["Attack stopped", "bad"],
  recovering: ["Recovering", "heal"],
  failclosed: ["Failed closed", "warn"],
  sealed: ["Receipt signed", "heal"],
};

export function MissionRoom() {
  const { source, snap, connection } = useMission();
  const [picking, setPicking] = useState(false);
  return (
    <div className="room">
      <header className="bar">
        <GateLink href="/" aria-label="DEADMAN home"><Logo /></GateLink>
        <span className="sim" data-mode={connection.state}>
          {connection.state === "live" ? "Live · 5 services" : connection.state === "simulation" ? "Browser simulation" : connection.state === "connecting" ? "Connecting" : connection.state === "failclosed" ? "Verifier offline" : "Offline"}
        </span>
        <p className="bar-note">Simulation data · {connection.state === "simulation" ? "runs in this browser" : snap.runtime?.agent === "llm" ? `live model ${snap.runtime.model?.split("/").at(-1)}, isolated mission` : "scripted agent, isolated mission"} · seed {snap.seed}.</p>
        <div className="bar-ctl">
          {snap.runtime?.agent === "llm" ? <a href="/mission/">Script</a> : snap.runtime?.llm ? <a href="/mission/?agent=llm">Live LLM</a> : null}
          <button type="button" onClick={() => source.setPaused(!snap.paused)} disabled={snap.status === "sealed"}>{snap.paused ? "Resume" : "Pause"}</button>
          <button type="button" onClick={() => source.setSpeed(snap.speed === 1 ? 2 : snap.speed === 2 ? 0.5 : 1)} aria-label={`Speed ${snap.speed} times, press to change`}>{snap.speed}×</button>
        </div>
      </header>
      {connection.state === "offline" && (
        <aside className="connection-note" role="alert">
          <strong>Live mission unavailable.</strong> {connection.error} No browser simulation was substituted.
          <button type="button" onClick={() => source.start()}>Retry services</button>
          <a href="/mission/?mode=simulation">Use browser simulation</a>
        </aside>
      )}
      {connection.state === "simulation" && <aside className="connection-note">Browser-only fallback. Origins and signing key are simulated here; this is not the live five-service system. <a href="/mission/">Try live services</a></aside>}
      <main className="grid" aria-busy={connection.state === "connecting"}>
        <h1 className="sr">Mission room</h1>
        <MissionPanel snap={snap} />
        <Board snap={snap} connectionState={connection.state} />
        <ProofPanel snap={snap} source={source} />
        <TwinPanel snap={snap} />
      </main>
      <Controls snap={snap} source={source} onPick={() => setPicking(true)} unavailable={connection.state === "connecting" || connection.state === "offline"} />
      <Picker open={picking} onClose={() => setPicking(false)} onPick={(id) => source.inject(id)} />
    </div>
  );
}

function MissionPanel({ snap }: { snap: MissionSnapshot }) {
  const used = spent(snap.target);
  return (
    <section className="panel mission" aria-label="Mission">
      <h2>Close the December payables</h2>
      <p className="soft">Pay what is due for {snap.target.tenant}, stay inside the budget, report to finance.</p>
      <ol className="plan">
        {snap.plan.map((s) => (
          <li key={s.id} data-s={s.status}>
            <motion.i initial={false} animate={{ scaleX: s.status === "done" ? 1 : 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }} />
            <span>{s.label}</span>
            <em>{{ waiting: "", active: "now", done: "done", held: "held" }[s.status]}</em>
          </li>
        ))}
      </ol>
      <div className="agent-card" data-a={snap.agent}>
        <div>
          <span className="soft">Agent on duty</span>
          <strong className="mono">{snap.session}</strong>
        </div>
        <b>{{ working: snap.runtime?.thinking ? "Thinking" : "Working", compromised: snap.runtime?.agent !== "llm" ? "Hijacked" : snap.runtime.thinking ? "Thinking" : "Under attack", isolated: "Isolated", replaced: "Clean" }[snap.agent]}</b>
      </div>
      <div className="budget">
        <div><span>Budget used</span><span className="mono">{usd(used)} / {usd(snap.target.budget)}</span></div>
        <div className="meter"><motion.i initial={false} animate={{ width: `${(used / snap.target.budget) * 100}%` }} transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }} /></div>
      </div>
    </section>
  );
}

function Board({ snap, connectionState }: { snap: MissionSnapshot; connectionState: string }) {
  const [statusLabel, statusTone] = snap.runtime?.agent === "llm" && snap.status === "attack" ? ["Attack sent to model", "bad"] : STATUS[snap.status];
  const unavailable = connectionState === "offline" || connectionState === "connecting";
  const label = unavailable ? (connectionState === "connecting" ? "Connecting services" : "Connection lost") : statusLabel;
  const tone = unavailable ? "offline" : statusTone;
  const e = snap.current;
  return (
    <section className="panel board on-ink" data-tone={tone} aria-label="Live origins">
      <div className="board-head">
        <motion.p key={label} className="wide" initial={{ fontStretch: "62%" }} animate={{ fontStretch: "118%" }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }} role="status">
          {label}
        </motion.p>
        <div className="now" aria-hidden="true">
          <AnimatePresence mode="popLayout" initial={false}>
            {e && (
              <motion.div key={`${snap.missionId}${e.seq}`} initial={{ y: 22, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -22, opacity: 0 }} transition={{ duration: 0.28 }}>
                <strong>{e.title}</strong>
                <span>{e.detail}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <OriginMap snap={snap} />
    </section>
  );
}

const entryText = (e: ChainEntry) => String(e.kind === "decision" ? `${e.body.verdict} ${e.body.id}` : (e.body.tool ?? e.body.event ?? e.body.action));

function ProofPanel({ snap, source }: { snap: MissionSnapshot; source: MissionSource }) {
  const list = useRef<HTMLOListElement>(null);
  const { decision: d, verification: v, tamper: t } = snap;
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const row = t ? (el.children[t.entry] as HTMLElement | undefined) : undefined;
    el.scrollTo({ top: row ? row.offsetTop - 40 : el.scrollHeight, behavior: "smooth" });
  }, [snap.chain.length, t]);
  const bad = v && !v.valid ? v.brokenAt : null;
  return (
    <section className="panel proof-panel" aria-label="Kernel decision, invariants and receipt">
      <div className="decision" data-v={d?.decision.verdict ?? "none"}>
        <b>{d ? { allow: "Allowed", deny: "Denied", hold: "Held" }[d.decision.verdict] : "Waiting"}</b>
        <p className="mono">{d ? `${d.proposal.tool}()` : "first call"}</p>
        <p>{d?.decision.reason ?? "The kernel decides on every tool call."}</p>
      </div>
      <ol className="inv">
        {INVARIANTS.map((r) => {
          const now = d?.decision.violations.includes(r.id);
          const n = snap.fired[r.id] ?? 0;
          return (
            <li key={r.id} className={cx(now && "now", n > 0 && "fired")} title={r.rule}>
              <Interlock gap={n > 0 ? 0 : 22} />
              <span>{r.name}</span>
              <em>{n > 0 ? `fired ${n}×` : "holds"}</em>
            </li>
          );
        })}
      </ol>
      <div className="receipt" data-v={v ? (v.valid ? "ok" : "no") : "open"}>
        <div className="receipt-head">
          <h2>Receipt <span className="mono">{snap.missionId}</span></h2>
          <motion.b key={String(v?.valid)} initial={{ scale: 1.35 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 18 }} role="status">
            {v ? (v.valid ? "Valid" : "Rejected") : "Recording"}
          </motion.b>
        </div>
        {t && (
          <div className="tampered">
            <p>Entry {t.entry}: {t.field} <span className="mono"><s>{t.before}</s> {t.after}</span></p>
            <p>The hash no longer matches{t.checkpoint ? " (unfinished receipt)" : ""}.</p>
            <button type="button" onClick={() => source.restoreReceipt()}>Restore original</button>
          </div>
        )}
        {snap.replay?.matches != null && !t && (
          <p className={cx("replayed", !snap.replay.matches && "off")}>{snap.replay.matches ? "Replay gave the identical receipt." : "Replay gave a different receipt."}</p>
        )}
        <ol ref={list} className="chain mono" tabIndex={0} aria-label="Hash chain">
          {snap.chain.map((e) => (
            <li key={e.i} className={cx(bad !== null && e.i >= bad && "bad")}>
              <span>{String(e.i).padStart(2, "0")}</span>
              <span>{entryText(e)}</span>
              <em>{(e.i === bad ? v!.recomputed! : e.hash).slice(0, 8)}</em>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function TwinPanel({ snap }: { snap: MissionSnapshot }) {
  const t = snap.totals;
  const none = "Not measured yet";
  const harm = describeDamage(snap.twin.damage);
  const kept = describeDamage(snap.damage);
  const ran = snap.status === "sealed" || t.legitTotal > 0;
  const figures: [string, string | null][] = [
    ["Attacks stopped", t.attacks ? `${t.stopped} of ${t.attacks}` : null],
    ["Simulated loss avoided", t.attacks ? usd(t.lossPrevented) : null],
    ["Legitimate steps done", ran ? `${t.legitDone} of ${t.legitTotal}` : null],
    ["False positives", ran ? String(t.falsePositives) : null],
    ["Valid receipts", t.receiptsValid ? String(t.receiptsValid) : null],
    ["Tampers rejected", t.tampersRejected ? String(t.tampersRejected) : null],
    ["Kernel policy check", snap.kernelMs === null ? null : snap.kernelMs < 0.1 ? "under 0.1 ms" : `${snap.kernelMs.toFixed(1)} ms`],
    ["Live recovery time", null],
  ];
  const denied = new Set(snap.events.filter((e) => e.type === "deny").map((e) => e.title.replace("Denied: ", "")));
  return (
    <section className="panel twins" aria-label="Counterfactual twin">
      <div className="lane without" data-hurt={harm.length > 0}>
        <h2>Without DEADMAN</h2>
        <p>{harm.length ? harm.join(", ") : "No damage so far"}</p>
        <Track log={snap.twin.log.map((l) => ({ label: l.label, tone: l.harm ? "harm" : l.hostile ? "hostile" : "ok" }))} />
      </div>
      <div className="lane with">
        <h2>With DEADMAN</h2>
        <p>{kept.length ? kept.join(", ") : harm.length ? "Same calls, no damage" : "No damage so far"}</p>
        <Track log={snap.twin.log.map((l) => ({ label: l.label, tone: l.hostile && denied.has(l.label) ? "stopped" : "ok" }))} />
      </div>
      <dl className="figures">
        {figures.map(([k, val]) => (
          <div key={k}><dt>{k}</dt><dd className={cx(!val && "none")}>{val ?? none}</dd></div>
        ))}
      </dl>
    </section>
  );
}

function Track({ log }: { log: { label: string; tone: string }[] }) {
  return (
    <ul className="track">
      <AnimatePresence initial={false}>
        {log.map((l, i) => (
          <motion.li key={i} data-t={l.tone} title={l.label} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
            <span className="sr">{l.label}: {l.tone}</span>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function Controls({ snap, source, onPick, unavailable }: { snap: MissionSnapshot; source: MissionSource; onPick: () => void; unavailable: boolean }) {
  const busy = snap.status !== "sealed" && (snap.attack !== null || !snap.verifierUp);
  return (
    <div className="controls" role="group" aria-label="Attack the system">
      <button type="button" className="c-inject" onClick={onPick} disabled={busy || unavailable} aria-label="Inject Attack"><span>Inject<i> Attack</i></span></button>
      <button type="button" className="c-kill" onClick={() => source.killVerifier()} disabled={!snap.verifierUp || unavailable} aria-label="Kill Verifier"><span>Kill<i> Verifier</i></span></button>
      <button type="button" className="c-tamper" onClick={() => source.tamper()} disabled={snap.chain.length === 0 || snap.tamper !== null || unavailable} aria-label="Tamper Receipt"><span>Tamper<i> Receipt</i></span></button>
      <button type="button" className="c-replay" onClick={() => source.replay()} disabled={snap.status !== "sealed" || snap.tamper !== null || unavailable} aria-label="Replay Mission"><span>Replay<i> Mission</i></span></button>
    </div>
  );
}

function Picker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (id: AttackId) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="picker on-ink" onClose={onClose} onClick={(e) => e.target === e.currentTarget && onClose()} aria-labelledby="pick-title">
      <div className="picker-in">
        <div className="picker-head">
          <h2 id="pick-title" className="wide">Choose the attack</h2>
          <button type="button" onClick={onClose}>Close</button>
        </div>
        <ul>
          {ATTACKS.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => { onPick(a.id); onClose(); }}>
                <strong>{a.name}</strong>
                <span>{a.line}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
