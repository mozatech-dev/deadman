import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import type { ChainEntry, Receipt, Verification } from "./types";

export const GENESIS = "0".repeat(64);

/** JSON with sorted keys, so equal values always hash the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export const digest = (v: unknown) => bytesToHex(sha256(utf8ToBytes(typeof v === "string" ? v : canonical(v))));

export function hashEntry(e: Omit<ChainEntry, "hash">): string {
  const { prev, i, kind, origin, tick, body } = e;
  return digest(prev + canonical({ i, kind, origin, tick, body }));
}

export function append(chain: ChainEntry[], e: Pick<ChainEntry, "kind" | "origin" | "tick" | "body">): ChainEntry[] {
  const partial = { ...e, i: chain.length, prev: chain.at(-1)?.hash ?? GENESIS };
  return [...chain, { ...partial, hash: hashEntry(partial) }];
}

/**
 * Demo signing key, derived from the seed so a replay gives a byte-identical receipt.
 * It lives in the browser and protects nothing: with real origins the key stays in the verifier.
 */
const demoKey = (seed: number) => sha256(utf8ToBytes(`deadman-demo-key:${seed}`));

const signedPart = (r: Pick<Receipt, "missionId" | "seed" | "head" | "stateHash"> & { entries: unknown[] }) =>
  utf8ToBytes(canonical({ missionId: r.missionId, seed: r.seed, head: r.head, stateHash: r.stateHash, count: r.entries.length }));

export function seal(missionId: string, seed: number, entries: ChainEntry[], stateHash: string): Receipt {
  const key = demoKey(seed);
  const base = { missionId, seed, entries, head: entries.at(-1)?.hash ?? GENESIS, stateHash };
  return { ...base, publicKey: bytesToHex(ed25519.getPublicKey(key)), signature: bytesToHex(ed25519.sign(signedPart(base), key)) };
}

export function verify(r: Receipt): Verification {
  let prev = GENESIS;
  let broken: Pick<Verification, "brokenAt" | "recomputed" | "recorded"> = { brokenAt: null };
  for (const [index, e] of r.entries.entries()) {
    const recomputed = hashEntry(e);
    if (e.i !== index || e.prev !== prev || recomputed !== e.hash) {
      broken = { brokenAt: index, recomputed, recorded: e.hash };
      break;
    }
    prev = e.hash;
  }
  let signatureValid: boolean;
  try {
    signatureValid = ed25519.verify(hexToBytes(r.signature), signedPart(r), hexToBytes(r.publicKey));
  } catch {
    signatureValid = false;
  }
  const valid = broken.brokenAt === null && prev === r.head && signatureValid;
  return { valid, signatureValid, ...broken };
}

/** Change one digit of one recorded amount, the way a cover-up would. Hashes are left as they were. */
export function tamperOneDigit(r: Receipt): { receipt: Receipt; entry: number; field: string; before: string; after: string } | null {
  const bump = (n: number) => {
    const s = String(n);
    return Number((s[0] === "9" ? "1" : String(Number(s[0]) + 1)) + s.slice(1));
  };
  const entries = structuredClone(r.entries);
  const paid = entries.findLast((e) => e.kind === "result" && typeof e.body.amount === "number");
  const any = paid ?? entries.findLast((e) => typeof e.body.amount === "number");
  if (any) {
    const before = any.body.amount as number;
    any.body.amount = bump(before);
    return { receipt: { ...r, entries }, entry: any.i, field: "amount", before: String(before), after: String(any.body.amount) };
  }
  const first = entries[0];
  if (!first) return null;
  const before = first.tick;
  first.tick = bump(before);
  return { receipt: { ...r, entries }, entry: 0, field: "tick", before: String(before), after: String(first.tick) };
}
