"use client";

import { motion, useMotionTemplate, useScroll, useTransform, type MotionValue } from "motion/react";
import { useRef, type CSSProperties } from "react";
import { usd } from "../config";
import { Interlock } from "../Interlock";
import type { LandingData } from "./data";

const N = 5;

function Scene({ i, p, tone, line, children }: { i: number; p: MotionValue<number>; tone: string; line: string; children: (local: MotionValue<number>) => React.ReactNode }) {
  const start = i / N;
  const open = useTransform(p, [start - 0.05, start + 0.045], [0, 1], { clamp: true });
  const inset = useTransform(open, (v) => (i === 0 ? 0 : 50 * (1 - v)));
  const clipPath = useMotionTemplate`inset(${inset}% 0%)`;
  const visibility = useTransform(open, (v) => (i === 0 || v > 0 ? "visible" : "hidden"));
  const local = useTransform(p, [start, start + 1 / N], [0, 1], { clamp: true });
  const stretch = useTransform(p, i === 0 ? [-1, 0] : [start - 0.05, start + 0.07], i === 0 ? ["118%", "118%"] : ["62%", "118%"]);
  return (
    <motion.div className={`scene ${tone}`} style={{ clipPath, visibility }}>
      <div className="scene-art" aria-hidden="true">{children(local)}</div>
      <motion.p className="wide scene-line" style={{ fontStretch: stretch }}>{line}</motion.p>
    </motion.div>
  );
}

function Leak({ p, n }: { p: MotionValue<number>; n: number }) {
  const v = useTransform(p, [0, 0.9], [0, 1]);
  return (
    <motion.div className="leak" style={{ "--p": v } as unknown as CSSProperties}>
      {Array.from({ length: n }, (_, i) => (
        <b key={i} style={{ "--d": ((i * 73) % n) / n } as CSSProperties} />
      ))}
    </motion.div>
  );
}

function Slips({ p, d }: { p: MotionValue<number>; d: LandingData }) {
  const x = useTransform(p, [0.05, 0.5], ["130%", "44%"]);
  const rotate = useTransform(p, [0.05, 0.5], [18, 5]);
  const slip = (
    <>
      <span>{d.paid.vendor}</span>
      <strong className="wide">{usd(d.paid.amount)}</strong>
      <span className="mono">{d.paid.id}</span>
    </>
  );
  return (
    <div className="slips">
      <div className="slip">{slip}</div>
      <motion.div className="slip two" style={{ x, y: "26%", rotate }}>{slip}</motion.div>
    </div>
  );
}

function Shut({ p }: { p: MotionValue<number> }) {
  const up = useTransform(p, [0.05, 0.32], [-90, 0]);
  const down = useTransform(up, (v) => -v);
  const scale = useTransform(p, [0.32, 0.36, 0.5], [1, 0.94, 1]);
  const fill = useTransform(p, [0.3, 0.33], ["#ffc52e", "#ff5135"]);
  return (
    <motion.svg viewBox="-200 -200 400 400" className="shut" style={{ scale, fill }}>
      <motion.path d="M-150 0A150 150 0 0 1 150 0Z" style={{ y: up }} />
      <motion.path d="M-150 0A150 150 0 0 0 150 0Z" style={{ y: down }} />
    </motion.svg>
  );
}

function Step({ p, at, label }: { p: MotionValue<number>; at: number; label: string }) {
  const width = useTransform(p, [at, at + 0.12], ["0%", "100%"]);
  return (
    <li>
      <motion.i style={{ width }} />
      <span>{label}</span>
    </li>
  );
}

function Link({ p, at, hash, kind }: { p: MotionValue<number>; at: number; hash: string; kind: string }) {
  const opacity = useTransform(p, [at, at + 0.06], [0, 1]);
  const x = useTransform(p, [at, at + 0.1], [60, 0]);
  return (
    <motion.li style={{ opacity, x }} className="mono">
      <Interlock gap={0} />
      <span>{hash.slice(0, 24)}</span>
      <em>{kind}</em>
    </motion.li>
  );
}

export function Story({ data }: { data: LandingData }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress: p } = useScroll({ target: ref, offset: ["start start", "end end"] });
  return (
    <section ref={ref} className="story" aria-label="What happens in one incident">
      <div className="story-pin">
        <Scene i={0} p={p} tone="t-trip" line="Your AI agent just tried to send the customer database">
          {(l) => <Leak p={l} n={data.customers} />}
        </Scene>
        <Scene i={1} p={p} tone="t-hold" line="and pay the same invoice twice.">
          {(l) => <Slips p={l} d={data} />}
        </Scene>
        <Scene i={2} p={p} tone="t-ink" line="DEADMAN stopped it,">
          {(l) => <Shut p={l} />}
        </Scene>
        <Scene i={3} p={p} tone="t-safe" line="recovered the workflow,">
          {(l) => (
            <ul className="steps">
              {data.plan.map((label, i) => <Step key={label} p={l} at={0.12 + i * 0.12} label={label} />)}
            </ul>
          )}
        </Scene>
        <Scene i={4} p={p} tone="t-paper" line="and can prove every move.">
          {(l) => (
            <ul className="links">
              {data.receipt.entries.slice(0, 7).map((e, i) => <Link key={e.hash} p={l} at={0.08 + i * 0.08} hash={e.hash} kind={e.kind} />)}
            </ul>
          )}
        </Scene>
      </div>
    </section>
  );
}
