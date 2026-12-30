"use client";

import { motion, useScroll, useTransform } from "motion/react";
import { useRef } from "react";
import { OriginGlyph } from "../OriginGlyph";
import type { OriginId } from "@/engine/types";

const ORIGINS: { id: OriginId; name: string; text: string; tone: string }[] = [
  { id: "agent", name: "Rogue Agent", tone: "t-trip", text: "Takes a business mission, gets hijacked, and reaches for every tool it has: data, payments, permissions, deletes." },
  { id: "kernel", name: "DEADMAN Kernel", tone: "t-hold", text: "Sits between the agent and everything else. A model may propose. Only fixed rules decide." },
  { id: "target", name: "Target SaaS", tone: "t-paper", text: "A sandbox company with customers, invoices, a ledger and fake keys. All of it synthetic." },
  { id: "verifier", name: "Forensic Verifier", tone: "t-ink", text: "Chains the hash of every proposal, decision and result, then signs the lot. Change one number and it no longer checks out." },
  { id: "recovery", name: "Recovery Agent", tone: "t-safe", text: "Revokes the session, voids what is still open, restores the snapshot and replays the safe work." },
];

function Sheet({ o, i }: { o: (typeof ORIGINS)[number]; i: number }) {
  const ref = useRef<HTMLLIElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "start start"] });
  const fontStretch = useTransform(scrollYProgress, [0.35, 1], ["62%", "118%"]);
  const scale = useTransform(scrollYProgress, [0.2, 1], [0.6, 1]);
  return (
    <li ref={ref} className={`sheet ${o.tone}`} style={{ "--i": i } as React.CSSProperties}>
      <motion.h3 className="wide" style={{ fontStretch }}>{o.name}</motion.h3>
      <p>{o.text}</p>
      <motion.div className="sheet-art" style={{ scale }}><OriginGlyph id={o.id} live /></motion.div>
    </li>
  );
}

export function Origins() {
  return (
    <section id="origins" className="origins">
      <header>
        <h2 className="wide">Five services. Separate responsibilities.</h2>
        <p>The attacker, the victim, the judge, the witness and the medic are designed as separate services, so killing one cannot silence the rest.</p>
      </header>
      <ol>{ORIGINS.map((o, i) => <Sheet key={o.id} o={o} i={i} />)}</ol>
    </section>
  );
}
