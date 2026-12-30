import { cx } from "./config";

/** The mark: a disc cut in two. `gap` is how far each half sits from the seam, in units of a 100-unit radius. */
export function Interlock({ gap = 14, vertical = false, className }: { gap?: number; vertical?: boolean; className?: string }) {
  return (
    <svg viewBox="-120 -120 240 240" className={cx("interlock", className)} aria-hidden="true">
      <g transform={vertical ? "rotate(90)" : undefined}>
        <path className="jaw" style={{ transform: `translateY(${-gap}px)` }} d="M-100 0A100 100 0 0 1 100 0Z" />
        <path className="jaw" style={{ transform: `translateY(${gap}px)` }} d="M-100 0A100 100 0 0 0 100 0Z" />
      </g>
    </svg>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <Interlock />
      <span>DEADMAN</span>
    </span>
  );
}
