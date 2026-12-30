"use client";

import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { verify } from "@/engine/receipt";
import type { ChainEntry, Receipt } from "@/engine/types";
import { cx } from "../config";
import { Interlock } from "../Interlock";

const text = (e: ChainEntry) => {
  const b = e.body;
  if (e.kind === "decision") return `${b.verdict} ${b.id}`;
  if (e.kind === "result") return `${b.tool}`;
  if (e.kind === "proposal") return `${b.tool}`;
  return String(b.event ?? b.action);
};

/** A real receipt with one editable amount. Verification runs in the browser on every change. */
export function Proof({ receipt }: { receipt: Receipt }) {
  const at = useMemo(() => receipt.entries.findIndex((e) => e.kind === "result" && typeof e.body.amount === "number"), [receipt]);
  const original = String(receipt.entries[at].body.amount);
  const [amount, setAmount] = useState(original);
  const edited = useMemo<Receipt>(() => {
    const entries = receipt.entries.map((e, i) => (i === at ? { ...e, body: { ...e.body, amount: Number(amount) } } : e));
    return { ...receipt, entries };
  }, [receipt, at, amount]);
  const check = useMemo(() => verify(edited), [edited]);
  const shown = edited.entries.slice(Math.max(0, at - 2), at + 4);
  const turn = (i: number) =>
    setAmount((a) => a.slice(0, i) + ((Number(a[i]) + 1) % 10 || (i === 0 ? 1 : 0)) + a.slice(i + 1));

  return (
    <section id="proof" className="proof">
      <div className="proof-copy">
        <h2 className="wide">Go on. Change one digit.</h2>
        <p>This browser-only example uses a public demo key, not the live verifier key. Press a digit in the amount and it is checked again, right here in your browser.</p>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={String(check.valid)}
            className={cx("verdict", check.valid ? "ok" : "no")}
            role="status"
            initial={{ scaleY: 0 }}
            animate={{ scaleY: 1 }}
            exit={{ scaleY: 0 }}
            transition={{ duration: 0.18, ease: [0.7, 0, 0.16, 1] }}
          >
            <strong className="wide">{check.valid ? "Valid" : "Rejected"}</strong>
            <span>{check.valid ? `${receipt.entries.length} entries, signature holds` : `Entry ${check.brokenAt} does not match its hash`}</span>
          </motion.div>
        </AnimatePresence>
        {!check.valid && <button type="button" className="undo" onClick={() => setAmount(original)}>Put it back</button>}
      </div>
      <ol className="slip-chain mono">
        {shown.map((e) => {
          const bad = check.brokenAt !== null && e.i >= check.brokenAt;
          return (
            <li key={e.i} className={cx(bad && "bad", e.i === at && "edit")}>
              <Interlock gap={bad ? 34 : 0} />
              <div>
                <span>{text(e)}</span>
                {e.i === at && (
                  <span className="digits" role="group" aria-label={`Amount, ${amount} dollars`}>
                    <i>$</i>
                    {amount.split("").map((c, i) => (
                      <button key={i} type="button" aria-label={`Digit ${c}, press to change`} onClick={() => turn(i)}>
                        <AnimatePresence mode="popLayout" initial={false}>
                          <motion.b key={c} initial={{ y: "70%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-70%", opacity: 0 }} transition={{ duration: 0.2 }}>{c}</motion.b>
                        </AnimatePresence>
                      </button>
                    ))}
                  </span>
                )}
                <em>{e.i === check.brokenAt ? `now ${check.recomputed!.slice(0, 18)}` : e.hash.slice(0, 22)}</em>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
