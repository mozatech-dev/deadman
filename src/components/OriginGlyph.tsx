import type { OriginId } from "@/engine/types";
import { cx } from "./config";

/** One shape per origin, all cut from the same disc. Drawn in a 200-unit box around 0,0. */
export function OriginShape({ id }: { id: OriginId }) {
  switch (id) {
    case "agent":
      return <g className="g-agent"><path d="M-80 -80A80 80 0 0 1 80 0A80 80 0 0 1 -80 80L-30 0Z" /></g>;
    case "kernel":
      return <g className="g-kernel"><path d="M-90 -14A90 90 0 0 1 90 -14Z" /><path d="M-90 14A90 90 0 0 0 90 14Z" /></g>;
    case "target":
      return <g className="g-target">{[-62, -18, 26].map((y) => <rect key={y} x="-80" y={y} width="160" height="36" rx="18" />)}</g>;
    case "verifier":
      return (
        <g className="g-verifier" fill="none" stroke="currentColor" strokeWidth="20">
          <circle cx="-48" r="36" /><circle cx="0" r="36" /><circle cx="48" r="36" />
        </g>
      );
    case "recovery":
      return (
        <g className="g-recovery">
          <path d="M0 -66A66 66 0 1 0 66 0" fill="none" stroke="currentColor" strokeWidth="28" strokeLinecap="round" />
          <circle cx="47" cy="-47" r="19" />
        </g>
      );
  }
}

export function OriginGlyph({ id, live }: { id: OriginId; live?: boolean }) {
  return (
    <svg viewBox="-110 -110 220 220" className={cx("glyph", live && "live")} fill="currentColor" aria-hidden="true">
      <OriginShape id={id} />
    </svg>
  );
}
