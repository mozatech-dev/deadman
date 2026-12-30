"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { INVARIANTS } from "@/engine/invariants";
import { cx } from "../config";
import { GateLink } from "../Transition";
import type { LandingData } from "./data";

const VERDICT = { allow: "Allowed", deny: "Denied", hold: "Held" } as const;

export function Attacks({ runs }: { runs: LandingData["runs"] }) {
  const [on, setOn] = useState(0);
  const run = runs[on];
  return (
    <section id="attacks" className="attacks on-ink">
      <header>
        <h2 className="wide">Six ways in. Pick one.</h2>
        <p>Each one really runs against the policy kernel, here and in the mission room.</p>
      </header>
      <div className="attacks-body">
        <ul>
          {runs.map((r, i) => (
            <li key={r.id}>
              <button
                type="button"
                className={cx("attack-row", i === on && "on")}
                aria-pressed={i === on}
                onClick={() => setOn(i)}
                onPointerEnter={(e) => e.pointerType === "mouse" && setOn(i)}
              >
                {r.name}
              </button>
            </li>
          ))}
        </ul>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={run.id}
            className="readout"
            initial={{ clipPath: "inset(50% 0% round 28px)" }}
            animate={{ clipPath: "inset(0% 0% round 28px)" }}
            exit={{ clipPath: "inset(50% 0% round 28px)" }}
            transition={{ duration: 0.26, ease: [0.7, 0, 0.16, 1] }}
          >
            <p className="readout-line">{run.line}</p>
            <ol>
              {run.readout.map((r, i) => (
                <li key={i} data-v={r.type}>
                  <b>{VERDICT[r.type]}</b>
                  <div>
                    <strong>{r.title}</strong>
                    <span>{r.detail}</span>
                    {r.violations.length > 0 && <em>{r.violations.map((v) => INVARIANTS[v - 1].name).join(", ")}</em>}
                  </div>
                </li>
              ))}
            </ol>
            <p className="readout-harm">
              <span>Same calls without DEADMAN</span>
              {run.harm.join(", ")}
            </p>
            <GateLink href={`/mission?attack=${run.id}`} className="btn btn-hold">Open mission</GateLink>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
}
