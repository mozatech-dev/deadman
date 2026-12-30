import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { decide } from "../src/engine/kernel";
import { canonical, digest } from "../src/engine/receipt";
import { isHealthy } from "../src/engine/target";
import type { Proposal } from "../src/engine/types";
import { assert, HttpError, jsonBody, Lock, MAX_MISSIONS, rpc, seedInput, send, START_MS, TTL, verifierReady, type Handler } from "./common";

export function kernelModule(): { handle: Handler; close: () => void } {
  const dbPath = process.env.KERNEL_DB_PATH ?? "./.data/kernel.sqlite";
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS missions(id TEXT PRIMARY KEY, seed INTEGER NOT NULL, mission_id TEXT NOT NULL, checkpoint TEXT NOT NULL, revoked TEXT NOT NULL DEFAULT '[]', session_no INTEGER NOT NULL DEFAULT 1, touched INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS journal(id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE, ordinal INTEGER NOT NULL, event_key TEXT NOT NULL, entry TEXT NOT NULL, ack INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id,ordinal), UNIQUE(id,event_key));
    CREATE TABLE IF NOT EXISTS grants(id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE, proposal_id TEXT NOT NULL, session TEXT NOT NULL, proposal TEXT NOT NULL, state_hash TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id,proposal_id,session));`);
  // A surviving SQLite row is an audit/checkpoint, not a live authorization.
  // Targets and capability registries are memory-only, so a new kernel boot
  // must not reuse old grants or let orphan rows consume live mission capacity.
  const active = new Set<string>();
  const locks = new Map<string, Lock>();
  const row = (id: string): any => {
    assert(active.has(id), 404, "Mission interrupted by kernel restart; begin a new mission");
    const r = db.prepare("SELECT * FROM missions WHERE id=?").get(id);
    assert(r, 404, "Kernel mission expired or unavailable; no execution");
    db.prepare("UPDATE missions SET touched=? WHERE id=?").run(Date.now(), id);
    return r;
  };
  const pending = (id: string) => (db.prepare("SELECT count(*) AS n FROM journal WHERE id=? AND ack=0").get(id) as any).n as number;
  const events = (id: string): any[] => db.prepare("SELECT * FROM journal WHERE id=? ORDER BY ordinal").all(id);
  async function flush(id: string) {
    for (const e of events(id)) {
      if (e.ack) continue;
      await rpc("verifier", `/internal/m/${id}/append`, { ordinal: e.ordinal, entry: JSON.parse(e.entry) });
      db.prepare("UPDATE journal SET ack=1 WHERE id=? AND ordinal=?").run(id, e.ordinal);
    }
  }
  async function journal(id: string, key: string, entry: any) {
    const serialized = canonical(entry);
    const old = db.prepare("SELECT entry FROM journal WHERE id=? AND event_key=?").get(id, key) as any;
    if (old) assert(old.entry === serialized, 409, "Durable journal conflict; execution is fail-closed");
    else {
      const ordinal = (db.prepare("SELECT count(*) AS n FROM journal WHERE id=?").get(id) as any).n;
      assert(ordinal < 1000, 429, "Mission journal limit reached");
      db.prepare("INSERT INTO journal(id,ordinal,event_key,entry) VALUES(?,?,?,?)").run(id, ordinal, key, serialized);
    }
    let up = true;
    try { await flush(id); } catch { up = false; }
    return { verifierUp: up, journal: pending(id) };
  }
  const cleanup = setInterval(() => {
    db.prepare("DELETE FROM missions WHERE touched < ?").run(Date.now() - TTL);
    for (const id of locks.keys()) if (!db.prepare("SELECT id FROM missions WHERE id=?").get(id)) { locks.delete(id); active.delete(id); }
  }, Math.min(TTL, 30_000)).unref();
  return {
    close: () => { clearInterval(cleanup); db.close(); },
    handle: async (req, res, path) => {
      const m = path.match(/^\/internal\/m\/([a-f0-9]{32})\/(create|log|view|decide|consume|checkpoint|revoke|resume|restart|seal|kill|tamper|restore|delete)$/);
      assert(m, 404, "Not found");
      const [, id, action] = m;
      if (!locks.has(id)) locks.set(id, new Lock());
      // GET checkpoint intentionally takes no mutation lock: target restore may fetch it
      // while recovery owns its separate mission lock.
      if (action === "checkpoint" && req.method === "GET") {
        const r = row(id); send(res, 200, { state: JSON.parse(r.checkpoint), session: `ap-agent#${r.session_no}` }); return;
      }
      await locks.get(id)!.run(async () => {
        if (action === "create" && req.method === "POST") {
          const data = await jsonBody(req);
          const seed = seedInput(data.seed);
          assert(active.has(id) || active.size < MAX_MISSIONS, 503, "Kernel mission capacity reached");
          const { state } = await rpc("target", `/internal/m/${id}/state`);
          db.prepare("DELETE FROM missions WHERE id=?").run(id);
          db.prepare("INSERT INTO missions(id,seed,mission_id,checkpoint,touched) VALUES(?,?,?,?,?)").run(id, seed, data.missionId, canonical(state), Date.now());
          active.add(id);
          await rpc("verifier", `/internal/m/${id}/start`, { seed, missionId: data.missionId }, START_MS.kernel);
          send(res, 200, { ok: true }); return;
        }
        const r = row(id);
        if (action === "view" && req.method === "GET") {
          let verifier: any = { chain: [], receipt: null };
          let up = false;
          try { verifier = await rpc("verifier", `/internal/m/${id}/state`); up = true; } catch { /* No genuine verifier reply: remain unavailable. */ }
          send(res, 200, { ...verifier, verifierUp: up, journal: pending(id), session: `ap-agent#${r.session_no}` }); return;
        }
        assert(req.method === "POST", 405, "Method not allowed");
        const data = await jsonBody(req);
        if (action === "delete") { active.delete(id); db.prepare("DELETE FROM missions WHERE id=?").run(id); locks.delete(id); send(res, 200, { ok: true }); return; }
        if (action === "log") {
          send(res, 200, await journal(id, data.key, data.entry)); return;
        }
        if (action === "decide") {
          const p = data.proposal as Proposal;
          const { state } = await rpc("target", `/internal/m/${id}/state`);
          // A genuine per-mission verifier IPC round trip on every authorization.
          const up = await verifierReady(id);
          const start = performance.now();
          const decision = decide(p, { state, verifierUp: up, revokedSessions: new Set(JSON.parse(r.revoked)) });
          const kernelMs = performance.now() - start;
          const recorded = await journal(id, data.key, { kind: "decision", origin: "kernel", tick: data.tick, body: { id: p.id, verdict: decision.verdict, violations: decision.violations, reason: decision.reason } });
          // Failure between the health probe and durable decision acknowledgement never grants execution.
          if (decision.verdict === "allow" && !recorded.verifierUp) {
            send(res, 200, { decision: { verdict: "hold", violations: [7], reason: "Verifier lost before authorization. Nothing executes." }, kernelMs, ...recorded }); return;
          }
          if (decision.verdict === "allow") {
            db.prepare("INSERT OR REPLACE INTO grants(id,proposal_id,session,proposal,state_hash,used) VALUES(?,?,?,?,?,0)").run(id, p.id, p.session, canonical(p), digest(state));
          }
          send(res, 200, { decision, kernelMs, ...recorded }); return;
        }
        if (action === "consume") {
          const p = data.proposal as Proposal;
          assert(await verifierReady(id), 503, "Verifier offline at execution gate; no target mutation");
          assert(!JSON.parse(r.revoked).includes(p.session) && p.session === `ap-agent#${r.session_no}`, 403, "Session revoked");
          const grant = db.prepare("SELECT * FROM grants WHERE id=? AND proposal_id=? AND session=?").get(id, p.id, p.session) as any;
          assert(grant && !grant.used && grant.proposal === canonical(p) && grant.state_hash === data.stateHash, 403, "Missing, stale, or consumed authorization");
          db.prepare("UPDATE grants SET used=1 WHERE id=? AND proposal_id=? AND session=?").run(id, p.id, p.session);
          send(res, 200, { allowed: true }); return;
        }
        if (action === "checkpoint") {
          const { state } = await rpc("target", `/internal/m/${id}/state`);
          assert(isHealthy(state), 409, "Unhealthy state cannot become a checkpoint");
          db.prepare("UPDATE missions SET checkpoint=? WHERE id=?").run(canonical(state), id);
          send(res, 200, { stateHash: digest(state) }); return;
        }
        if (action === "revoke") {
          const session = `ap-agent#${r.session_no}`;
          db.prepare("UPDATE missions SET revoked=? WHERE id=?").run(canonical([...new Set([...JSON.parse(r.revoked), session])]), id);
          db.prepare("DELETE FROM grants WHERE id=? AND session=?").run(id, session);
          send(res, 200, { session }); return;
        }
        if (action === "resume") {
          const { state } = await rpc("target", `/internal/m/${id}/state`);
          assert(isHealthy(state) && await verifierReady(id), 503, "Cannot resume without healthy target and verifier");
          db.prepare("UPDATE missions SET session_no=session_no+1 WHERE id=?").run(id);
          send(res, 200, { session: `ap-agent#${r.session_no + 1}`, healthy: true }); return;
        }
        if (action === "restart") {
          const flushed = pending(id);
          await rpc("verifier", `/internal/m/${id}/start`, { seed: r.seed, missionId: r.mission_id }, START_MS.kernel);
          db.prepare("UPDATE journal SET ack=0 WHERE id=?").run(id);
          await flush(id);
          send(res, 200, { flushed }); return;
        }
        if (action === "kill") { send(res, 200, await rpc("verifier", `/internal/m/${id}/kill`, {})); return; }
        if (action === "seal") {
          assert(pending(id) === 0, 503, "Unacknowledged journal entries; cannot sign");
          const { state } = await rpc("target", `/internal/m/${id}/state`);
          send(res, 200, await rpc("verifier", `/internal/m/${id}/seal`, { stateHash: digest(state) })); return;
        }
        if (action === "tamper" || action === "restore") { send(res, 200, await rpc("verifier", `/internal/m/${id}/${action}`, {})); return; }
        throw new HttpError(404, "Not found");
      });
    },
  };
}
