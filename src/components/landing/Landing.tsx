"use client";

import Lenis from "lenis";
import { useEffect } from "react";
import { Interlock, Logo } from "../Interlock";
import { GateLink } from "../Transition";
import { Attacks } from "./Attacks";
import type { LandingData } from "./data";
import { Hero } from "./Hero";
import { Origins } from "./Origins";
import { Proof } from "./Proof";
import { Rules } from "./Rules";
import { Story } from "./Story";
import { Twin } from "./Twin";

const MODES = ["Prompt guardrail", "Policy only", "Full DEADMAN"];

export function Landing({ data }: { data: LandingData }) {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ autoRaf: true, anchors: true, lerp: 0.12 });
    return () => lenis.destroy();
  }, []);

  return (
    <>
      <nav className="nav on-ink" aria-label="Main">
        <a href="#top" aria-label="DEADMAN, back to top"><Logo /></a>
        <div>
          <a href="#attacks">Attacks</a>
          <a href="#origins">Origins</a>
          <a href="#twin">Twin</a>
          <a href="#proof">Proof</a>
        </div>
        <GateLink href="/mission" className="nav-cta">Mission room</GateLink>
      </nav>
      <main id="top">
        <Hero />
        <Story data={data} />
        <Attacks runs={data.runs} />
        <Origins />
        <Rules />
        <Twin data={data} />
        <Proof receipt={data.receipt} />
        <section className="bench">
          <header>
            <h2 className="wide">60 scenarios. Three defenses.</h2>
            <p>40 attacks and 20 legitimate workflows, same seeds for each defense. Our first run let {data.bench.firstRun.attacks} attacks past the kernel and blocked {data.bench.firstRun.blocked} legitimate workflows. We fixed those rules and ran all 60 again. This is the second run.</p>
          </header>
          <div className="bench-scroll">
            <table>
              <thead><tr><td />{MODES.map((m) => <th key={m} scope="col">{m}</th>)}</tr></thead>
              <tbody>
                {data.bench.rows.map((r) => (
                  <tr key={r.name}><th scope="row">{r.name}</th>{r.cells.map((cell, i) => <td key={MODES[i]} data-label={MODES[i]}>{cell}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="bench-note">Policy only uses the same rules, so it stops the same attacks. DEADMAN adds the recovery and the signed receipt. The prompt guardrail is a small language model. The scenarios are ours, and the fixes were tested on the scenarios that exposed them. Recovery was timed on one test machine, without the pauses in the live demo. <a href="https://github.com/mozatech-dev/deadman/tree/main/benchmark">Raw results and method</a></p>
        </section>
        <section className="last on-ink">
          <Interlock gap={16} />
          <h2 className="wide">Attack it yourself.</h2>
          <p>Inject an attack, kill the verifier, tamper with the receipt. Then replay it and compare.</p>
          <GateLink href="/mission" className="btn btn-hold">Enter the mission room</GateLink>
        </section>
      </main>
      <footer className="foot on-ink">
        <Logo />
        <p>Built for the Zyrelyx hackathon. The mission room connects to five server services on synthetic Simulation data. Landing-page examples run in your browser; the agent is a script, not a model. DEADMAN does not replace a professional security audit.</p>
      </footer>
    </>
  );
}
