"use client";

import { animate, AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { MissionEvent, MissionSnapshot, OriginId } from "@/engine/types";
import { cx } from "../config";
import { OriginShape } from "../OriginGlyph";

interface Layout {
  w: number;
  h: number;
  nodes: Record<OriginId, { x: number; y: number; r: number; label: [number, number, "start" | "middle" | "end"] }>;
  paths: Record<string, string>;
  vertical: boolean;
  open: number;
}

const WIDE: Layout = {
  w: 800, h: 430, vertical: false, open: 16,
  nodes: {
    agent: { x: 96, y: 215, r: 46, label: [96, 292, "middle"] },
    kernel: { x: 400, y: 215, r: 84, label: [496, 322, "start"] },
    target: { x: 704, y: 215, r: 46, label: [704, 292, "middle"] },
    verifier: { x: 400, y: 52, r: 38, label: [456, 48, "start"] },
    recovery: { x: 400, y: 380, r: 34, label: [344, 384, "end"] },
  },
  paths: {
    "agent-kernel": "M96 215H400",
    "kernel-target": "M400 215H704",
    "kernel-verifier": "M400 215V52",
    "recovery-agent": "M400 380H176Q96 380 96 300V215",
    "recovery-target": "M400 380H624Q704 380 704 300V215",
    "recovery-verifier": "M400 380H300Q266 380 266 346V86Q266 52 300 52H400",
  },
};

const TALL: Layout = {
  w: 300, h: 430, vertical: true, open: 11,
  nodes: {
    agent: { x: 150, y: 42, r: 30, label: [202, 38, "start"] },
    kernel: { x: 150, y: 206, r: 54, label: [150, 284, "middle"] },
    target: { x: 150, y: 372, r: 30, label: [202, 368, "start"] },
    verifier: { x: 262, y: 206, r: 25, label: [298, 250, "end"] },
    recovery: { x: 38, y: 206, r: 24, label: [2, 250, "start"] },
  },
  paths: {
    "agent-kernel": "M150 42V206",
    "kernel-target": "M150 206V372",
    "kernel-verifier": "M150 206H262",
    "recovery-agent": "M38 206V82Q38 42 78 42H150",
    "recovery-target": "M38 206V332Q38 372 78 372H150",
    "recovery-verifier": "M38 206V150Q38 122 66 122H234Q262 122 262 150V206",
  },
};

const NAMES: Record<OriginId, string> = { agent: "Rogue Agent", kernel: "Kernel", target: "Target SaaS", verifier: "Verifier", recovery: "Recovery" };

/** Which path an event travels, and in which direction. */
function route(e: MissionEvent): { key: string; reverse: boolean } | null {
  if (e.from === e.to) return null;
  const key = `${e.from}-${e.to}`;
  return key in WIDE.paths ? { key, reverse: false } : { key: `${e.to}-${e.from}`, reverse: true };
}

function Packet({ d, reverse, tone, ms, stopAt = 1 }: { d: string; reverse: boolean; tone: string; ms: number; stopAt?: number }) {
  const path = useRef<SVGPathElement>(null);
  const trail = useRef<SVGPathElement>(null);
  const dot = useRef<SVGGElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const p = path.current!;
    const len = p.getTotalLength();
    const c = animate(0, stopAt, {
      duration: still ? 0 : ms / 1000,
      ease: [0.6, 0, 0.2, 1],
      onUpdate: (v) => {
        const at = p.getPointAtLength(len * (reverse ? 1 - v : v));
        dot.current?.setAttribute("transform", `translate(${at.x} ${at.y})`);
        const run = len * v;
        trail.current?.setAttribute("stroke-dasharray", reverse ? `0 ${len - run} ${run} 0` : `${run} ${len}`);
      },
    });
    return () => c.stop();
  }, [d, reverse, ms, stopAt, still]);
  return (
    <motion.g className={cx("packet", tone)} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
      <path ref={path} d={d} fill="none" />
      <path ref={trail} d={d} className="trail" />
      <g ref={dot}><circle r="13" /></g>
    </motion.g>
  );
}

function useTall() {
  const [tall, setTall] = useState(false);
  useEffect(() => {
    const q = matchMedia("(max-width: 700px)");
    const on = () => setTall(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return tall;
}

export function OriginMap({ snap }: { snap: MissionSnapshot }) {
  const tall = useTall();
  const L = tall ? TALL : WIDE;
  const e = snap.current;
  const via = e && route(e);
  const passing = e?.type === "allow" || e?.type === "result";
  const shut = !snap.verifierUp || e?.type === "deny" || e?.type === "hold" || snap.agent === "isolated";
  const gap = shut ? 0 : passing ? L.open : L.open * 0.4;
  const tone = !e ? "" : e.type === "deny" || e.type === "hold" || (e.hostile && e.type !== "allow") ? "bad" : e.from === "recovery" || e.type === "seal" ? "heal" : "good";
  const state: Record<OriginId, string> = {
    agent: { working: "working", compromised: (snap.runtime?.agent === "llm" ? "under attack" : "hijacked"), isolated: "isolated", replaced: "fresh session" }[snap.agent],
    kernel: snap.status === "sealed" ? "sealed" : shut ? "shut" : passing ? "open" : "checking",
    target: Object.values(snap.damage).every((n) => n === 0) ? "clean" : "damaged",
    verifier: snap.verifierUp ? `${snap.chain.length} entries` : `offline, ${snap.journal} waiting`,
    recovery: e?.from === "recovery" ? "acting" : "standing by",
  };
  const ms = Math.min(620, 700 / snap.speed);

  return (
    <svg className="map" viewBox={`0 0 ${L.w} ${L.h}`} role="img" aria-label={(Object.keys(NAMES) as OriginId[]).map((k) => `${NAMES[k]}: ${state[k]}`).join(". ")}>
      {Object.entries(L.paths).map(([k, d]) => <path key={k} d={d} className={cx("wire", via?.key === k && "lit")} />)}
      <AnimatePresence>
        {e && via && (
          <Packet
            key={`${snap.missionId}-${e.seq}-${tall}`}
            d={L.paths[via.key]}
            reverse={via.reverse}
            tone={tone}
            ms={ms}
            stopAt={e.type === "proposal" ? 1 - L.nodes.kernel.r / (tall ? 164 : 304) - 0.02 : 1}
          />
        )}
      </AnimatePresence>

      {(Object.keys(L.nodes) as OriginId[]).map((id) => {
        const n = L.nodes[id];
        const down = id === "verifier" && !snap.verifierUp;
        const hit = e && (e.to === id || e.from === id);
        return (
          <g key={id} className={cx("node", `n-${id}`, down && "down", id === "agent" && snap.agent)} data-shut={id === "kernel" && shut}>
            {id === "kernel" ? (
              <g transform={`translate(${n.x} ${n.y})${L.vertical ? " rotate(90)" : ""}`}>
                {[-1, 1].map((s) => (
                  <motion.path
                    key={s}
                    className="k-jaw"
                    d={`M${-n.r} 0A${n.r} ${n.r} 0 0 ${s === -1 ? 1 : 0} ${n.r} 0Z`}
                    animate={{ y: s * gap }}
                    transition={shut ? { type: "spring", stiffness: 900, damping: 26 } : { type: "spring", stiffness: 160, damping: 20 }}
                  />
                ))}
              </g>
            ) : (
              <g transform={`translate(${n.x} ${n.y})`}>
                <circle r={n.r} className="disc" />
                <g transform={`scale(${n.r / 165})`}><OriginShape id={id} /></g>
                {id === "agent" && (
                  <motion.g initial={false} animate={{ opacity: snap.agent === "isolated" ? 1 : 0, scale: snap.agent === "isolated" ? 1 : 1.8 }} transition={{ type: "spring", stiffness: 380, damping: 22 }}>
                    <circle r={n.r + 11} className="cage" />
                  </motion.g>
                )}
              </g>
            )}
            {hit && (
              <motion.circle
                key={e.seq}
                cx={n.x}
                cy={n.y}
                className={cx("pulse", tone)}
                initial={{ r: n.r, opacity: 0.9, strokeWidth: 9 }}
                animate={{ r: n.r + 34, opacity: 0, strokeWidth: 0 }}
                transition={{ duration: 0.8, delay: e.to === id && e.from !== id ? (ms / 1000) * 0.8 : 0, ease: "easeOut" }}
              />
            )}
            <text x={n.label[0]} y={n.label[1]} textAnchor={n.label[2]}>
              <tspan className="name">{NAMES[id]}</tspan>
              <tspan className="state" x={n.label[0]} dy={tall ? 14 : 18}>{state[id]}</tspan>
            </text>
          </g>
        );
      })}
    </svg>
  );
}
