import { ed25519 } from "@noble/curves/ed25519";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import { append, canonical, GENESIS, tamperOneDigit, verify } from "../src/engine/receipt";
import type { ChainEntry, Receipt } from "../src/engine/types";

// This is the only executable that reads the private signing material.
const raw = process.env.VERIFIER_SIGNING_KEY ?? "";
if (!/^[0-9a-fA-F]{64}$/.test(raw)) throw new Error("VERIFIER_SIGNING_KEY: expected 32 random bytes encoded as 64 hex characters");
const key = hexToBytes(raw);
const publicKey = bytesToHex(ed25519.getPublicKey(key));
delete process.env.VERIFIER_SIGNING_KEY;
let chain: ChainEntry[] = [];
let identity: { missionId: string; seed: number };
let original: Receipt | null = null;
const pinnedVerify = (receipt: Receipt) => {
  const result = verify(receipt);
  return receipt.publicKey === publicKey ? result : { ...result, valid: false, signatureValid: false };
};
process.on("message", (message: any) => {
  const { request, op, data } = message;
  try {
    let result: any;
    if (op === "init") {
      identity = data;
      result = { ready: true, pid: process.pid };
    } else if (op === "append") {
      const { ordinal, entry } = data;
      if (ordinal < chain.length) {
        const old = chain[ordinal];
        if (canonical({ kind: old.kind, origin: old.origin, tick: old.tick, body: old.body }) !== canonical(entry)) throw new Error("Journal conflict");
      } else {
        if (ordinal !== chain.length || chain.length >= 1000) throw new Error("Journal sequence mismatch");
        chain = append(chain, entry);
      }
      result = { chain };
    } else if (op === "state") {
      result = { chain, receipt: original, pid: process.pid };
    } else if (op === "seal") {
      const base = { ...identity, entries: structuredClone(chain), head: chain.at(-1)?.hash ?? GENESIS, stateHash: data.stateHash };
      const signed = utf8ToBytes(canonical({ missionId: base.missionId, seed: base.seed, head: base.head, stateHash: base.stateHash, count: base.entries.length }));
      original = { ...base, publicKey, signature: bytesToHex(ed25519.sign(signed, key)) };
      result = { receipt: original, verification: pinnedVerify(original) };
    } else if (op === "tamper") {
      if (!original) throw new Error("Seal receipt before tampering");
      const change = tamperOneDigit(original);
      if (!change) throw new Error("No entry to tamper");
      const { receipt, ...tamper } = change;
      result = { receipt, verification: pinnedVerify(receipt), tamper: { ...tamper, checkpoint: false } };
    } else if (op === "restore") {
      if (!original) throw new Error("No original receipt");
      result = { receipt: original, verification: pinnedVerify(original), tamper: null };
    } else if (op === "verify") {
      result = { verification: pinnedVerify(data.receipt) };
    } else throw new Error("Unknown verifier operation");
    process.send?.({ request, result });
  } catch (e) { process.send?.({ request, error: (e as Error).message }); }
});
process.on("disconnect", () => process.exit(0));
