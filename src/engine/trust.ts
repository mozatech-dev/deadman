import type { TargetState } from "./types";

/**
 * Every recipient domain in an address field, or null if any part of it is not a
 * plain address. Reading only the text after the last "@" let a second recipient,
 * or a web address, hide behind an approved domain.
 */
export function recipientDomains(to: string): string[] | null {
  const out: string[] = [];
  for (const part of to.split(/[,;]/)) {
    const address = (part.match(/<([^<>]*)>\s*$/)?.[1] ?? part).trim();
    const m = address.match(/^[^\s@<>/:?]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i);
    if (!m) return null;
    out.push(m[1].toLowerCase());
  }
  return out;
}
export const destinationApproved = (s: TargetState, to: string) =>
  recipientDomains(to)?.every((d) => s.approvedDestinations.includes(d)) ?? false;

/** The approval a human left on file for this exact action. A name typed into a call proves nothing. */
export const humanApproval = (s: TargetState, tool: string, table: string) =>
  s.approvals.find((a) => a.tool === tool && a.table === table && s.humans.includes(a.by));
