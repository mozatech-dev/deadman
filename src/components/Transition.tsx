"use client";

import { MotionConfig } from "motion/react";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentProps, type MouseEvent } from "react";
import { Interlock } from "./Interlock";

type Phase = "idle" | "closing" | "opening";
const Go = createContext<(href: string) => void>(() => {});

const CLOSE_MS = 620;
const OPEN_MS = 900;

/** Page change as a gate: two halves shut on the old page, then open on the new one. */
export function Transition({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const router = useRouter();
  const pathname = usePathname();
  const from = useRef(pathname);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));

  const open = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setPhase("opening");
    later(() => setPhase("idle"), OPEN_MS);
  }, []);

  const go = useCallback(
    (href: string) => {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return router.push(href);
      setPhase("closing");
      later(() => router.push(href), CLOSE_MS);
      later(open, 6000); // never leave the gate shut if the route fails to load
    },
    [router, open],
  );

  useEffect(() => {
    if (from.current === pathname) return;
    from.current = pathname;
    const t = setTimeout(open, 220);
    return () => clearTimeout(t);
  }, [pathname, open]);

  return (
    <MotionConfig reducedMotion="user">
      <Go.Provider value={go}>
        {children}
        <div className="gate" data-phase={phase} aria-hidden="true">
          <div className="gate-half" />
          <div className="gate-half" />
          <Interlock gap={0} className="gate-mark" />
        </div>
      </Go.Provider>
    </MotionConfig>
  );
}

export function GateLink({ href, onClick, ...rest }: Omit<ComponentProps<typeof NextLink>, "href"> & { href: string }) {
  const go = useContext(Go);
  return (
    <NextLink
      href={href}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        go(href);
      }}
      {...rest}
    />
  );
}
