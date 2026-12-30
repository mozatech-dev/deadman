import { digest } from "../src/engine/receipt";
import { assert, jsonBody, rpc, send, type Handler, START_MS } from "./common";

export function recoveryModule(): Handler {
  return async (req, res, path) => {
    const m = path.match(/^\/internal\/m\/([a-f0-9]{32})\/(isolate|void|restore|resume|restart|reverify)$/);
    assert(m, 404, "Not found");
    assert(req.method === "POST", 405, "Method not allowed");
    await jsonBody(req);
    const [, id, action] = m;
    if (action === "isolate") {
      const { session } = await rpc("kernel", `/internal/m/${id}/revoke`, {});
      send(res, 200, { action: "revoke_session", session }); return;
    }
    if (action === "void") {
      const [checkpoint, target] = await Promise.all([rpc("kernel", `/internal/m/${id}/checkpoint`), rpc("target", `/internal/m/${id}/state`)]);
      const key = (p: any) => `${p.invoice}:${p.amount}:${p.session}`;
      const kept = new Set(checkpoint.state.payments.map(key));
      send(res, 200, { action: "void_open", count: target.state.payments.filter((p: any) => !kept.has(key(p))).length }); return;
    }
    if (action === "restore") {
      // Real target RPC. Target obtains the trusted checkpoint from SQLite itself.
      const restored = await rpc("target", `/internal/m/${id}/restore`, {});
      send(res, 200, { action: "restore", stateHash: digest(restored.state) }); return;
    }
    if (action === "resume") {
      const { session, healthy } = await rpc("kernel", `/internal/m/${id}/resume`, {});
      send(res, 200, { action: "resume", healthy, session }); return;
    }
    if (action === "restart") {
      const { flushed } = await rpc("kernel", `/internal/m/${id}/restart`, {}, START_MS.recovery);
      send(res, 200, { action: "restart_verifier", flushed }); return;
    }
    // Uses a real verifier-signed checkpoint to check every hash and the signature.
    const { verification } = await rpc("kernel", `/internal/m/${id}/seal`, {});
    assert(verification.valid, 503, "Re-verification failed; cannot resume");
    send(res, 200, { action: "reverify", valid: true });
  };
}
