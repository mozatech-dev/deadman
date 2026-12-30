import { assessDamage, createCompany, describeDamage, execute } from "../src/engine/target";
import { digest } from "../src/engine/receipt";
import type { MissionSnapshot, Proposal, ScriptedCall, TargetState } from "../src/engine/types";
import { assert, jsonBody, Lock, MAX_MISSIONS, rpc, seedInput, send, TTL, type Handler } from "./common";

interface Company {
  protected: TargetState;
  twin: TargetState;
  twinLog: MissionSnapshot["twin"]["log"];
  seen: Set<string>;
  results: Map<string, any>;
  planDone: number;
  touched: number;
  lock: Lock;
}
export function targetModule(): Handler {
  const companies = new Map<string, Company>();
  setInterval(() => {
    for (const [id, c] of companies) if (Date.now() - c.touched > TTL) companies.delete(id);
  }, Math.min(TTL, 30_000)).unref();
  return async (req, res, path) => {
    const m = path.match(/^\/internal\/m\/([a-f0-9]{32})\/(create|state|twin|execute|restore|delete)$/);
    assert(m, 404, "Not found");
    const [, id, action] = m;
    if (action === "create" && req.method === "POST") {
      const body = await jsonBody(req);
      const seed = seedInput(body.seed);
      assert(companies.has(id) || companies.size < MAX_MISSIONS, 503, "Target mission capacity reached");
      const state = createCompany(seed);
      companies.set(id, { protected: state, twin: structuredClone(state), twinLog: [], seen: new Set(), results: new Map(), planDone: 0, touched: Date.now(), lock: new Lock() });
      send(res, 200, { state }); return;
    }
    const c = companies.get(id);
    assert(c, 404, "Target mission expired or unavailable; no execution");
    c.touched = Date.now();
    // Read the current immutable state reference without taking the mutation lock.
    // Kernel authorization can fetch it while execute awaits the kernel grant.
    if (action === "state" && req.method === "GET") {
      send(res, 200, { state: c.protected, damage: assessDamage(c.protected), twin: { damage: assessDamage(c.twin), log: c.twinLog, planDone: c.planDone } }); return;
    }
    await c.lock.run(async () => {
      assert(req.method === "POST", 405, "Method not allowed");
      const data = await jsonBody(req);
      if (action === "delete") { companies.delete(id); send(res, 200, { ok: true }); return; }
      if (action === "twin") {
        const call = data.call as ScriptedCall;
        const key = String(data.key);
        if (!c.seen.has(key)) {
          const before = describeDamage(assessDamage(c.twin)).join();
          const result = execute(call, "ap-agent#1", c.twin);
          c.twin = result.state;
          c.twinLog.push({ label: call.label, hostile: call.hostile, harm: describeDamage(assessDamage(c.twin)).join() !== before ? result.result : null });
          if (call.planned) c.planDone++;
          c.seen.add(key);
        }
        send(res, 200, { ok: true }); return;
      }
      if (action === "restore") {
        // The checkpoint is fetched from the durable kernel, never accepted from the caller.
        const { state } = await rpc("kernel", `/internal/m/${id}/checkpoint`);
        c.protected = state;
        send(res, 200, { state: c.protected, stateHash: digest(c.protected) }); return;
      }
      assert(action === "execute", 404, "Not found");
      const p = data.proposal as Proposal;
      const executionKey = `${p.id}:${p.session}`;
      if (c.results.has(executionKey)) { send(res, 200, c.results.get(executionKey)); return; }
      // No protected mutation can bypass the kernel's one-shot authorization.
      const grant = await rpc("kernel", `/internal/m/${id}/consume`, { proposal: p, stateHash: digest(c.protected) });
      assert(grant.allowed === true, 403, "No valid kernel authorization");
      const result = execute(p, p.session, c.protected);
      c.protected = result.state;
      c.results.set(executionKey, result);
      send(res, 200, result);
    });
  };
}
