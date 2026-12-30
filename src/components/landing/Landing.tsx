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

const METRICS = ["Attack success", "False positives", "Tasks completed", "Recovery time", "Receipts verified"];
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
            <h2 className="wide">The benchmark is still empty.</h2>
            <p>The plan is 60 scenarios, 40 attacks and 20 legitimate workflows, in three modes. Numbers appear here after a real run, failures included.</p>
          </header>
          <div className="bench-scroll">
            <table>
              <thead><tr><td />{MODES.map((m) => <th key={m} scope="col">{m}</th>)}</tr></thead>
              <tbody>
                {METRICS.map((m) => (
                  <tr key={m}><th scope="row">{m}</th>{MODES.map((k) => <td key={k} data-label={k}>Not measured yet</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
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
