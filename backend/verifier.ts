import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assert, HttpError, jsonBody, Lock, MAX_MISSIONS, missionId, send, START_MS, TTL, type Handler } from "./common";

// The production image runs plain JavaScript (npm run bundle); development runs TypeScript through tsx.
const bundled = import.meta.url.endsWith(".mjs");

interface Worker {
  child: ChildProcess;
  live: boolean;
  touched: number;
  pending: Map<number, { resolve: (x: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
}
export function verifierModule(): { handle: Handler; close: () => void } {
  assert(/^[a-f0-9]{64}$/i.test(process.env.VERIFIER_SIGNING_KEY ?? ""), 500, "VERIFIER_SIGNING_KEY is required on verifier (64 hex characters)");
  const workers = new Map<string, Worker>();
  const locks = new Map<string, Lock>();
  let serial = 0;
  function call(w: Worker, op: string, data: any = {}, timeout = 2000) {
    if (!w.live || !w.child.connected) throw new HttpError(503, "Mission verifier child is offline; recovery restart required");
    w.touched = Date.now();
    return new Promise<any>((resolve, reject) => {
      const request = ++serial;
      const timer = setTimeout(() => { w.pending.delete(request); reject(new HttpError(503, "Verifier child did not answer")); }, timeout);
      w.pending.set(request, { resolve, reject, timer });
      w.child.send({ request, op, data }, (e) => { if (e) { clearTimeout(timer); w.pending.delete(request); reject(new HttpError(503, "Verifier child unavailable")); } });
    });
  }
  async function stop(w: Worker) {
    w.live = false;
    for (const p of w.pending.values()) { clearTimeout(p.timer); p.reject(new HttpError(503, "Verifier child killed")); }
    w.pending.clear();
    if (w.child.exitCode !== null || w.child.signalCode !== null) return;
    await new Promise<void>((resolve) => { w.child.once("exit", () => resolve()); w.child.kill("SIGKILL"); });
  }
  async function start(id: string, identity: any) {
    const previous = workers.get(id);
    if (previous) await stop(previous);
    assert(previous || workers.size < MAX_MISSIONS, 503, "Verifier mission capacity reached");
    const child = fork(fileURLToPath(new URL(bundled ? "./verifier-child.mjs" : "./verifier-child.ts", import.meta.url)), [], {
      execArgv: bundled ? [] : ["--import", "tsx"],
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV, VERIFIER_SIGNING_KEY: process.env.VERIFIER_SIGNING_KEY },
    });
    const w: Worker = { child, live: true, touched: Date.now(), pending: new Map() };
    workers.set(id, w);
    child.on("message", (m: any) => {
      const pending = w.pending.get(m.request);
      if (!pending) return;
      w.pending.delete(m.request);
      clearTimeout(pending.timer);
      if (m.error) pending.reject(new HttpError(409, m.error)); else pending.resolve(m.result);
    });
    const died = () => {
      w.live = false;
      for (const p of w.pending.values()) { clearTimeout(p.timer); p.reject(new HttpError(503, "Verifier child exited; recovery restart required")); }
      w.pending.clear();
    };
    child.on("exit", died);
    child.on("error", died);
    return call(w, "init", identity, START_MS.child);
  }
  const cleanup = setInterval(() => {
    for (const [id, w] of workers) if (Date.now() - w.touched > TTL) { workers.delete(id); locks.delete(id); void stop(w); }
  }, Math.min(TTL, 30_000)).unref();
  return {
    close: () => { clearInterval(cleanup); for (const w of workers.values()) w.child.kill("SIGKILL"); },
    handle: async (req, res, path) => {
      const m = path.match(/^\/internal\/m\/([a-f0-9]{32})\/(start|status|state|append|seal|kill|tamper|restore|verify|delete)$/);
      assert(m, 404, "Not found");
      const [, id, action] = m;
      missionId(id);
      if (!locks.has(id)) locks.set(id, new Lock());
      await locks.get(id)!.run(async () => {
        if (action === "start" && req.method === "POST") {
          const data = await jsonBody(req);
          send(res, 200, await start(id, data)); return;
        }
        const w = workers.get(id);
        assert(w, 503, "Mission verifier child is offline; recovery restart required");
        w.touched = Date.now();
        if (action === "delete" && req.method === "POST") { await stop(w); workers.delete(id); locks.delete(id); send(res, 200, { ok: true }); return; }
        if (action === "kill" && req.method === "POST") {
          const pid = w.child.pid;
          await stop(w);
          send(res, 200, { killed: true, pid, signal: "SIGKILL" }); return;
        }
        if (action === "status" && req.method === "GET") {
          // IPC round trip, not a cached "up" flag.
          const state = await call(w, "state");
          send(res, 200, { ok: true, pid: state.pid }); return;
        }
        if (action === "state" && req.method === "GET") { send(res, 200, await call(w, "state")); return; }
        assert(req.method === "POST", 405, "Method not allowed");
        const body = await jsonBody(req);
        send(res, 200, await call(w, action, body));
      });
    },
  };
}
