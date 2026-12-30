"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { isAttackId } from "@/engine/scenarios";
import { SimulationSource, type MissionSource } from "@/engine/source";
import { LiveSource, type Connection } from "@/engine/live-source";
import { SEED } from "../config";

/** Live by default. Browser simulation is an explicit, clearly labelled fallback. */
const createSource = (): MissionSource => new LiveSource(SEED);

export function useMission() {
  const [source, setSource] = useState(createSource);
  const snap = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("mode") === "simulation" && source.kind !== "simulation") {
      source.dispose();
      setSource(new SimulationSource(SEED));
      return;
    }
    if (params.get("agent") === "llm" && source instanceof LiveSource && source.agent !== "llm") {
      source.dispose();
      setSource(new LiveSource(SEED, "llm"));
      return;
    }
    const attack = params.get("attack");
    const t = setTimeout(() => source.start(isAttackId(attack) ? attack : undefined), 900);
    const release = () => source.dispose();
    // Browser Back can revive a page whose mission was already released; start a fresh one.
    const revive = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    window.addEventListener("pagehide", release);
    window.addEventListener("pageshow", revive);
    return () => { clearTimeout(t); window.removeEventListener("pagehide", release); window.removeEventListener("pageshow", revive); source.dispose(); };
  }, [source]);
  const connection: Connection = source instanceof LiveSource
    ? source.connection
    : { state: "simulation", error: null };
  return { source, snap, connection };
}
