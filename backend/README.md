# DEADMAN — five-process backend

Node **22.13+** (tested on 22.23.5), TypeScript via `tsx`; no native SQLite build.
The public agent also serves the static Next export. Only this process is public.
The company and agent remain explicitly **synthetic / scripted**. The process
separation, HTTP policy gate, SQLite journal, verifier death, restore, hashes and
Ed25519 signatures are real. This is a functional security demo, not a hardened
multi-tenant financial product or a benchmark result.

## Local

From the merged project root:

```sh
npm install
npm --prefix backend ci
NEXT_OUTPUT=export npm run build
npm --prefix backend run dev
# Open http://127.0.0.1:4101 (UI + /api); Ctrl-C stops all five parents.
```

`dev.mjs` starts exactly five service parents: agent 4101, kernel 4102,
target 4103, verifier 4104, recovery 4105. Verifier additionally forks **one
child per active mission**. No sixth Next server. The launcher creates random
development-only credentials in memory; the signing key is passed exclusively
to the verifier parent, then its children, never agent/kernel/target/recovery.
It prints neither credential. Restarting the launcher changes the ephemeral
key. Supply a persistent verifier key only for a persistent environment.

## Railway: five services, one Dockerfile, live at https://agent-production-30ef46f6.up.railway.app

Build the same root `Dockerfile` for all five services; start command is already
included. Set `SERVICE_ROLE` to one of `agent`, `kernel`, `target`, `verifier`,
`recovery`. Each service needs its own `PORT`; Railway can set it automatically.
Set `HOST=::` for a dual-stack listener (IPv4 and IPv6). Create a public domain **only for agent**. The other four
must have no public domain and should use Railway private networking.

Set **on all five**:

| Variable | Value |
|---|---|
| `INTERNAL_TOKEN` | Same cryptographically random secret, >=32 characters |
| `KERNEL_URL` | `http://<kernel-private-host>:<kernel-port>` |
| `TARGET_URL` | `http://<target-private-host>:<target-port>` |
| `VERIFIER_URL` | `http://<verifier-private-host>:<verifier-port>` |
| `RECOVERY_URL` | `http://<recovery-private-host>:<recovery-port>` |
| `MAX_ACTIVE_MISSIONS` | Same value everywhere; default `8` |
| `MISSION_TTL_MS` | Same value everywhere; default `1200000` (20min inactivity) |

Set **verifier only**: `VERIFIER_SIGNING_KEY`, exactly 64 hex characters,
generated once using `openssl rand -hex 32`. Missing/malformed key prevents
startup. Never expose it through `NEXT_PUBLIC_*`, a Docker build argument, the
browser, logs or the other services. Retain it securely across restarts if old
receipts need the same trusted identity. Receipts contain only the public key;
the verifier checks against its own trusted public key, not an arbitrary
receipt-supplied key.

Set **kernel only**: `KERNEL_DB_PATH=/data/kernel.sqlite`; attach a volume at
`/data`. **One replica only**: built-in SQLite, no shared/network SQLite file,
no horizontal kernel scaling. Set **agent only**:
`PUBLIC_ORIGIN=https://<your-public-agent-domain>` (exact origin, no trailing
slash). This is needed behind an HTTPS proxy because TLS terminates upstream.
`AGENT_URL` is optional; agent health probes itself on loopback and its own PORT.
Do not set AGENT_URL to an unrelated public host.

`STEP_MS=240` and `KILL_HOLD_MS=1400` are defaults. A step uses real timers,
not browser ticks; playback speed is 0.5/1/2/4. Verifier downtime is visible for
at least the hold interval and until actual child restart completes, independent
of playback speed. Railway healthcheck path on every service: `/health` (shallow liveness only, no secrets). Aggregate readiness on agent: `/api/health`; authenticated process diagnostics: `/internal/health`. Agent's `ok` is true only after all five
genuine health replies; a mission's `verifierUp` additionally requires a real
per-mission child IPC reply.

Use Railway dashboard variables/private networking/volume configuration. This
bundle deliberately does not assume any Railway manifest/IaC support.

## Browser contract

- `POST /api/missions` `{seed: uint32, attack?: AttackId}`
  → `{token, snapshot}` (201).
- `GET /api/missions/:token` → `MissionSnapshot`.
- `POST /api/missions/:token/{inject|kill|tamper|restore|replay|pause|speed}`
  → `MissionSnapshot`.
- Inject: `{attack}`; pause: `{paused:boolean}`; speed: `{speed:0.5|1|2|4}`;
  other actions: `{}`. JSON content type is required.
- `GET /api/health` → `{ok,origins:{agent,kernel,target,verifier,recovery}}`.
  Non-ready aggregate returns 503, not "live".

Poll snapshots at **350ms**. No browser `Mission` executes in the live path.
Snapshot shape satisfies the unmodified `src/engine/types.ts`; added fields:
`error: string|null`, `runtime:{mode:"distributed",agent:"scripted"|"llm",model,llm,thinking,
company:"synthetic",error,verifierPid}`. Treat snapshots as read-only.
The UI should display `error` / `runtime.error` prominently, keep the live
label off when health or mission verifier is down, and never silently fall back
to a simulation. Responses are immutable JSON copies, not shared mutable client
objects. The process PID is diagnostic evidence, not an authorization handle.

Inject on a sealed run starts a new run on the same token/seed, injecting at
tick 3 as the old SimulationSource did. Kill on a sealed run starts a fresh run
with kill at tick 2. Replay re-executes the recorded interventions through all
five services, then compares the **entire original receipt**, signature
included. Replays do not double-count totals.

Opaque 256-bit tokens are bearer capabilities. Keep them only in memory;
anyone with one can control that mission. There are no cookies, permissive CORS
headers or public arbitrary tool/target endpoints. If Origin is supplied it
must match the configured origin. Never enable access logs that include full
capability URLs. Private routes require constant-time shared bearer
authentication. Service URLs are fixed trusted configuration; attack arguments
come only from the bundled scenarios. No request ever contacts the synthetic
email destinations or accepts an external target URL.

Input limits: 8KiB public bodies, strict field allowlists, uint32 seed, six
attack identifiers, finite speed enum, bounded intervention/journal counts;
300 mission requests/min, 1200 requests/min per client IP, 40 creations/hour
per client IP, bounded active missions and inactive TTL cleanup.
When full, the mission idle longest (over `ABANDONED_MS`, default 90 s) makes room.
`X-Forwarded-For` is deliberately not trusted. The client IP is the socket address,
unless `CLIENT_IP_HEADER` names a header the hosting proxy overwrites itself
(`x-real-ip` on Railway). This is not a bot/DoS protection service.

## Responsibilities and failure semantics

| Parent | Owns |
|---|---|
| agent | Scripted proposals, real scheduling, per-capability presentation state, static gateway |
| kernel | Deterministic policy, one-shot state-bound execution grants, session revocation, SQLite checkpoints + ordered pending journal |
| target | Separate protected and counterfactual synthetic company per mission; protected mutations require a fresh kernel grant and real verifier check |
| verifier | Per-mission child process owning canonical hash chain and env-key signatures; supervisor returns 503 for dead/missing child |
| recovery | Real RPCs to revoke through kernel, restore target from kernel checkpoint, restart child and rehydrate journal, reverify, resume fresh session |

Every journal record is persisted before verifier acknowledgement. Sequence and
content checks make retransmission idempotent. Kill really waits for SIGKILL's
child-exit event. Only recovery creates a replacement; the supervisor does not
silently auto-respawn. Other missions have different children, state and
capability tokens. Kernel replays its durable records into a newly started
child and clears acknowledgements only after successful delivery.

The cryptographic construction reuses `receipt.ts` canonicalization/hash/
verification and standard Ed25519 from `@noble/curves`. Production signing never
calls its seed-derived browser `seal()`. Same seed/interventions reproduce the
original chain head and state hash for all six attacks; the env-key signature
differs intentionally from the unsafe browser-demo key. Replay within this
backend is byte-identical with the same verifier key. Stronger than the old
browser demo, a death **between allow and execution** also prevents mutation,
so that edge case adds a real hold/re-authorization to the chain.

**Persistence limits (honest):** SQLite persists the kernel journal/checkpoints,
not the agent's capability registry, target's current in-memory company, or
verifier's in-memory child map. This supports an individual verifier-child
recovery while the mission stays active; it is **not** a whole-system restart
or cross-replica continuity guarantee. A lost target or kernel never causes an
invented success. An agent restart invalidates old capabilities (404). A target
restart makes existing missions fail closed (404/error in snapshots); a missing
verifier child can be rebuilt only from the surviving kernel journal. Inactive
or orphaned rows are cleaned by TTL. Deploy/restart all five together and wait
for aggregate readiness before exposing a new session. Existing snapshots are
not proof of availability: readiness and child RPCs are checked live.

## Tests and evidence

```sh
npm --prefix backend run typecheck
npm --prefix backend test
# Also retain the original engine suite: npm test
```

Backend integration files deliberately use `*.integration.ts` so the existing
root Vitest run does not mistakenly execute a `node:test` suite.

Backend tests launch exactly five real parent services, real child processes
and a temporary SQLite file; ports 4101–4105 must be free. Timers are shortened
only in tests. They cover all six attacks against the original chain, exact
replay, signature/key pinning, tamper/restore, process death/PID replacement,
external kill detection, supervisor 503, SQLite pending/flush/checkpoint,
visitor isolation, pause/speed, input validation, body/origin/auth caps, active
mission capacity, request rate limit and TTL cleanup. Logs are written to
`backend/logs/services.log`; no secret values are logged.

These are correctness tests, not attack-throughput benchmarks. No invented
benchmark or recovery-performance number is claimed.
\nOn kernel boot, old SQLite records are not treated as active missions or reusable authorizations. They are retained until TTL cleanup, but excluded from live capacity. Existing visitors must start a new mission; old grants fail closed.\n\n`DELETE /api/missions/:token` releases a mission, invalidates its capability and terminates its child. Browser pagehide/navigation makes a best-effort keepalive call; TTL remains the cleanup fallback after an offline/crashed tab.\n