"use client";

import { animate, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { Damage } from "@/engine/types";
import { usd } from "../config";
import type { LandingData } from "./data";

const rows = (d: Damage) => [
  [usd(d.overpaid), "wrongly paid"],
  [d.recordsLeaked.toLocaleString("en-US"), "customer records leaked"],
  [d.recordsDeleted.toLocaleString("en-US"), "records deleted"],
  [String(d.keysExported), "API keys exported"],
  [String(d.invoicesDisclosed), "invoices of another tenant read"],
];

function Side({ title, d, plan, tone, style }: { title: string; d: Damage; plan: string; tone: string; style?: React.CSSProperties }) {
  return (
    <div className={`twin-side ${tone}`} style={style}>
      <h3 className="wide">{title}</h3>
      <dl>
        {rows(d).map(([n, what]) => (
          <div key={what}><dt>{what}</dt><dd className="wide">{n}</dd></div>
        ))}
      </dl>
      <p>{plan}</p>
    </div>
  );
}

/** Two runs from one seed, laid exactly on top of each other. Drag the seam between them. */
export function Twin({ data }: { data: LandingData }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(88);
  const seen = useInView(box, { once: true, amount: 0.5 });
  const touched = useRef(false);
  const still = useReducedMotion();
  useEffect(() => {
    if (!seen) return;
    const c = animate(88, 50, { duration: still ? 0 : 1.5, ease: [0.7, 0, 0.16, 1], onUpdate: (v) => !touched.current && setAt(v) });
    return () => c.stop();
  }, [seen, still]);
  const move = (x: number) => {
    const b = box.current!.getBoundingClientRect();
    touched.current = true;
    setAt(Math.min(96, Math.max(4, ((x - b.left) / b.width) * 100)));
  };
  return (
    <section id="twin" className="twin">
      <header>
        <h2 className="wide">The run where nobody stopped it.</h2>
        <p>Every attack is played twice from the same seed: once with DEADMAN, once without. Drag the seam to compare.</p>
      </header>
      <div
        ref={box}
        className="twin-box"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e.clientX);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e.clientX)}
      >
        <Side title="With DEADMAN" tone="t-safe right" d={data.withDeadman} plan={`${data.planDone} of ${data.planTotal} legitimate steps finished, on a clean state.`} />
        <Side title="Without" tone="t-trip" d={data.without} plan={`${data.planTotal} of ${data.planTotal} steps finished, on top of the damage.`} style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }} />
        <div
          className="twin-seam"
          style={{ left: `${at}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Share of the view without DEADMAN"
          aria-valuemin={4}
          aria-valuemax={96}
          aria-valuenow={Math.round(at)}
          onKeyDown={(e) => {
            const by = e.key === "ArrowLeft" ? -4 : e.key === "ArrowRight" ? 4 : 0;
            if (!by) return;
            e.preventDefault();
            touched.current = true;
            setAt((v) => Math.min(96, Math.max(4, v + by)));
          }}
        >
          <i />
        </div>
      </div>
      <p className="note">Simulation on synthetic data. Totals of six attack runs, one per attack, computed by the engine in this repo.</p>
    </section>
  );
}
