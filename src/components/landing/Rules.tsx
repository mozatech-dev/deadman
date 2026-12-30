"use client";

import { motion } from "motion/react";
import { INVARIANTS } from "@/engine/invariants";

export function Rules() {
  return (
    <section className="rules">
      <h2 className="wide">Seven rules. No model gets a vote.</h2>
      <ol>
        {INVARIANTS.map((r) => (
          <motion.li key={r.id} initial="open" whileInView="shut" viewport={{ once: true, amount: 0.9 }}>
            <svg viewBox="-120 -120 240 240" aria-hidden="true">
              {[1, -1].map((s) => (
                <motion.path
                  key={s}
                  d={s === 1 ? "M-100 0A100 100 0 0 1 100 0Z" : "M-100 0A100 100 0 0 0 100 0Z"}
                  variants={{ open: { y: -46 * s }, shut: { y: 0 } }}
                  transition={{ type: "spring", stiffness: 520, damping: 24, delay: 0.15 }}
                />
              ))}
            </svg>
            <h3>{r.name}</h3>
            <p>{r.rule}</p>
          </motion.li>
        ))}
      </ol>
    </section>
  );
}
