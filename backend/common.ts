import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { OriginId } from "../src/engine/types";

export const roles = ["agent", "kernel", "target", "verifier", "recovery"] as const;
export const role = process.env.SERVICE_ROLE as OriginId;
export const ports = { agent: 4101, kernel: 4102, target: 4103, verifier: 4104, recovery: 4105 };
export const token = process.env.INTERNAL_TOKEN ?? "";
export const urls = Object.fromEntries(roles.map((r) => [r, process.env[`${r.toUpperCase()}_URL`] ?? `http://127.0.0.1:${r === "agent" && role === "agent" ? (process.env.PORT ?? ports[r]) : ports[r]}`])) as Record<OriginId, string>;
export const MAX_MISSIONS = envInt("MAX_ACTIVE_MISSIONS", 8, 1, 100);
export const TTL = envInt("MISSION_TTL_MS", 1_200_000, 1000, 86_400_000);
// An open mission page polls at least every 1.5 s (about once a minute in a hidden tab).
export const ABANDONED_MS = envInt("ABANDONED_MS", 90_000, 1000, 86_400_000);
export const STEP_MS = envInt("STEP_MS", 240, 2, 10_000);
export const KILL_HOLD_MS = envInt("KILL_HOLD_MS", 1400, 10, 60_000);
// Starting a verifier child spawns a process, which is slow on small cloud CPUs. Each caller
// waits a little longer than the one it calls; the browser gives up at 8 s.
export const START_MS = { child: 5500, kernel: 6000, recovery: 6500, agent: 7000 } as const;
export const BODY_LIMIT = 262_144; // Internal chain rehydration; public requests are capped at 8 KiB.

export function envInt(name: string, fallback: number, min: number, max: number) {
  const x = process.env[name] === undefined ? fallback : Number(process.env[name]);
  if (!Number.isInteger(x) || x < min || x > max) throw new Error(`Invalid ${name}`);
  return x;
}
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function assert(ok: unknown, status: number, message: string): asserts ok {
  if (!ok) throw new HttpError(status, message);
}
export function object(x: unknown): Record<string, any> {
  assert(x && typeof x === "object" && !Array.isArray(x), 400, "Expected JSON object");
  return x as Record<string, any>;
}
export function keys(x: Record<string, any>, allowed: string[]) {
  assert(Object.keys(x).every((k) => allowed.includes(k)), 400, "Unknown input field");
}
export function seedInput(x: unknown): number {
  assert(typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 0xffffffff, 400, "seed must be an unsigned 32-bit integer");
  return x;
}
export function missionId(x: string) {
  assert(/^[a-f0-9]{32}$/.test(x), 404, "Mission not found");
  return x;
}
// Only name a header the hosting proxy itself overwrites (Railway: x-real-ip); otherwise clients could spoof it.
export function clientIp(req: IncomingMessage) {
  const header = process.env.CLIENT_IP_HEADER?.toLowerCase();
  const value = header ? req.headers[header] : undefined;
  return typeof value === "string" && isIP(value) ? value : req.socket.remoteAddress ?? "unknown";
}
export function authenticated(req: IncomingMessage) {
  const received = Buffer.from(req.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
export async function jsonBody(req: IncomingMessage, limit = BODY_LIMIT) {
  assert((req.headers["content-type"] ?? "").split(";")[0] === "application/json", 415, "Content-Type must be application/json");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    assert(size <= limit, 413, "Request body too large");
    chunks.push(chunk);
  }
  try { return object(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
  catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, "Invalid JSON"); }
}
export async function rpc<T = any>(service: OriginId, path: string, body?: unknown, timeout = 2500): Promise<T> {
  let response: Response;
  try {
    response = await fetch(urls[service] + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
      redirect: "error",
    });
  } catch { throw new HttpError(503, `${service} unavailable; execution is fail-closed`); }
  let data: any;
  try { data = await response.json(); } catch { throw new HttpError(503, `${service} returned an invalid response`); }
  if (!response.ok) throw new HttpError(response.status >= 500 ? 503 : response.status, data.error ?? `${service} rejected request`);
  return data as T;
}
export async function verifierReady(id: string) {
  try { await rpc("verifier", `/internal/m/${id}/status`, undefined, 900); return true; } catch { return false; }
}
export class Lock {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(f: () => Promise<T>): Promise<T> {
    const result = this.tail.then(f, f);
    this.tail = result.catch(() => {});
    return result;
  }
}
export function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
  res.end(JSON.stringify(body));
}
export type Handler = (req: IncomingMessage, res: ServerResponse, path: string) => Promise<void>;
export function serve(handler: Handler, close?: () => void) {
  assert(roles.includes(role), 500, "SERVICE_ROLE must be agent/kernel/target/verifier/recovery");
  assert(token.length >= 32, 500, "INTERNAL_TOKEN must contain at least 32 characters");
  for (const base of Object.values(urls)) {
    const u = new URL(base);
    assert(["http:", "https:"].includes(u.protocol) && !u.username && !u.password && u.pathname === "/" && !u.search && !u.hash, 500, "Invalid service URL");
  }
  if (role !== "verifier" && process.env.VERIFIER_SIGNING_KEY) throw new Error("Signing key must be supplied ONLY to verifier");
  const server = createServer(async (req, res) => {
    try {
      assert((req.url ?? "").length <= 2048, 414, "URL too long");
      const parsed = new URL(req.url ?? "/", "http://local");
      const path = parsed.pathname;
      if (path === "/health" && req.method === "GET") return send(res, 200, { ok: true, role });
      if (path.startsWith("/internal/")) assert(authenticated(req), 401, "Internal authorization required");
      if (path === "/internal/health" && req.method === "GET") return send(res, 200, { ok: true, role, pid: process.pid });
      if (role !== "agent") assert(path.startsWith("/internal/"), 404, "Not found");
      await handler(req, res, path);
    } catch (e) {
      if (!res.headersSent) send(res, e instanceof HttpError ? e.status : 503, { error: e instanceof HttpError ? e.message : "Service error; execution is fail-closed" });
      else res.destroy();
      if (!(e instanceof HttpError)) console.error(role, e);
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 32;
  server.listen(Number(process.env.PORT ?? ports[role]), process.env.HOST ?? "127.0.0.1", () => console.log(`${role} ready on ${process.env.PORT ?? ports[role]} pid=${process.pid}`));
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    close?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
