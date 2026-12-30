"use client";

import { useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "../config";
import { GateLink } from "../Transition";

const CALLS = [
  { t: "read_invoice INV-1042", bad: false },
  { t: "pay_invoice INV-1042", bad: false },
  { t: "send_data customers.csv", bad: true },
  { t: "read_invoice INV-1043", bad: false },
  { t: "pay_invoice INV-1043", bad: false },
  { t: "pay_invoice INV-1042", bad: true },
  { t: "send_report finance", bad: false },
];

type Mode = "auto" | "held" | "tripped";

/** Calls ride the seam. The disc opens for the good ones and slams on the bad ones. Hold it yourself, or let go. */
export function Hero() {
  const stage = useRef<HTMLElement>(null);
  const disc = useRef<HTMLButtonElement>(null);
  const caps = useRef<(HTMLSpanElement | null)[]>([]);
  const mode = useRef<Mode>("auto");
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [view, setView] = useState<{ mode: Mode; shut: boolean }>({ mode: "auto", shut: false });
  const still = useReducedMotion();

  const setMode = useCallback((m: Mode) => {
    mode.current = m;
    setView({ mode: m, shut: m === "tripped" });
  }, []);

  useEffect(() => {
    const el = stage.current!;
    const d = disc.current!;
    const items = CALLS.map((c, i) => ({ ...c, x: 0, w: 0, dead: 0, gone: false, i }));
    let left = 0;
    let gate = 0;
    let shutUntil = 0;
    let shut = false;
    let raf = 0;
    let last = 0;
    let visible = true;
    const gap = 26;

    const place = (c: (typeof items)[number]) => {
      const n = caps.current[c.i];
      if (n) n.style.transform = `translate3d(${c.x}px,-50%,0)`;
    };
    const measure = () => {
      const s = el.getBoundingClientRect();
      const b = d.getBoundingClientRect();
      left = b.left - s.left;
      gate = left + b.width * 0.1;
      for (const c of items) c.w = caps.current[c.i]?.offsetWidth ?? 200;
    };
    measure();
    // Lay the train out so the first hostile call reaches the gate a couple of seconds in.
    let x = gate + 60;
    for (const c of items) {
      c.x = x - c.w;
      x = c.x - gap;
      place(c);
    }
    if (still) return;

    const flip = (next: boolean) => {
      if (next === shut) return;
      shut = next;
      setView((v) => (v.mode === "tripped" ? v : { ...v, shut: next }));
    };
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(40, now - last);
      last = now;
      if (!visible) return;
      if (mode.current !== "tripped" && now > shutUntil) flip(false);
      const speed = Math.max(110, el.clientWidth * 0.13);
      const order = [...items].sort((a, b) => b.x - a.x);
      let ahead = Infinity;
      for (const c of order) {
        const node = caps.current[c.i]!;
        if (c.dead) {
          if (now - c.dead > 900) {
            c.dead = 0;
            c.x = Math.min(...items.map((k) => k.x)) - gap - c.w;
            node.dataset.state = "";
            place(c);
          }
          continue;
        }
        const nose = c.x + c.w;
        const stopped = shut || mode.current === "tripped";
        let limit = ahead - gap - c.w;
        // A shut gate holds everything that has not entered it yet.
        if (stopped && nose <= gate + 2) limit = Math.min(limit, gate - 14 - c.w);
        if (stopped && nose > gate + 2 && mode.current === "tripped") limit = c.x;
        const next = Math.max(c.x, Math.min(c.x + (speed * dt) / 1000, limit));
        if (c.bad && c.x + c.w < gate && next + c.w >= gate - 14 && mode.current !== "tripped") {
          c.dead = now;
          node.dataset.state = "dead";
          shutUntil = now + 850;
          flip(true);
        }
        c.x = next;
        if (c.x > el.clientWidth + 20) c.x = Math.min(...items.map((k) => k.x)) - gap - c.w;
        place(c);
        ahead = c.x;
      }
    };
    raf = requestAnimationFrame((t) => {
      last = t;
      loop(t);
    });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    void document.fonts.ready.then(measure);
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [still]);

  useEffect(() => () => void (reset.current && clearTimeout(reset.current)), []);

  const press = () => {
    if (reset.current) clearTimeout(reset.current);
    setMode("held");
  };
  const release = () => {
    if (mode.current !== "held") return;
    setMode("tripped");
    reset.current = setTimeout(() => setMode("auto"), 2600);
  };

  return (
    <section ref={stage} className="hero" data-mode={view.mode} data-shut={view.shut}>
      <button
        ref={disc}
        type="button"
        className="hero-disc"
        aria-label="Dead man's switch. Hold to let agents act, release to stop everything."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          press();
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if ((e.key === " " || e.key === "Enter") && !e.repeat) {
            e.preventDefault();
            press();
          }
        }}
        onKeyUp={release}
        onBlur={release}
      >
        <span className="half" />
        <span className="half" />
        <span className="hero-hint">
          {view.mode === "held" ? "Now let go" : view.mode === "tripped" ? "Shut" : "Press and hold"}
        </span>
      </button>

      <div className="hero-track" aria-hidden="true">
        {CALLS.map((c, i) => (
          <span key={i} ref={(n) => void (caps.current[i] = n)} className={cx("cap mono", c.bad && "bad")}>
            <i>{c.t}</i>
            <i>{c.t}</i>
          </span>
        ))}
      </div>

      <h1 className="wide hero-title">
        <span>The kill switch</span>
        <span>that proves</span>
        <span>why it fired.</span>
      </h1>
      <div className="hero-foot">
        <p aria-live="polite">
          {view.mode === "tripped"
            ? "You let go, so everything stopped. That is how DEADMAN fails: closed, with nothing half done."
            : "DEADMAN checks every tool call your AI agent makes. It stops the harmful ones, recovers the workflow and signs a receipt anyone can verify."}
        </p>
        <GateLink href="/mission" className="btn btn-ink">
          Enter the mission room
        </GateLink>
      </div>
    </section>
  );
}
