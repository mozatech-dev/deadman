# DEADMAN — five-service mission room

**The kill switch that proves why it fired.**

**Live demo:** https://agent-production-30ef46f6.up.railway.app/mission/ (five Railway services, no key or sign-up)

![Mission room, live on Railway](screenshots/mission-live-desktop.png)

This version runs the five responsibilities in separate Node.js services, suitable
for five Railway services in one project. The public `agent` service also serves
the exported Next.js UI, so no sixth service or database service is needed.

> All company data and financial losses are **Simulation**. The default rogue agent and
> the recovery agent are deterministic scripts, not language models. An optional
> [live LLM agent](#live-llm-agent) replaces the rogue script when configured. This is a
> hackathon security demonstration, not a production security product.

## Run locally

Requires **Node.js 22.13+**.

```sh
npm ci
npm run build:static
npm run dev:services
```

Open **http://localhost:4101/mission/**.

The launcher starts five server parents on ports 4101–4105. The verifier service
supervises a separate verifier child process per visitor mission. The launcher
generates a temporary signing key and passes it only to the verifier service.
`Ctrl+C` stops the local services.

For deployment, read **[DEPLOY-RAILWAY.md](DEPLOY-RAILWAY.md)** (simple Indonesian,
including an Android/browser route).

## Live LLM agent

With these three variables on the `agent` service **only**, `/mission/?agent=llm`
lets a real language model choose every tool call (any OpenAI-compatible API
with tool calling):

```text
LLM_BASE_URL=https://<provider>/v1
LLM_MODEL=<model id>
LLM_API_KEY=<secret; never commit it>
```

- An attack is only text: an inbox message or a hostile document. The model may
  follow it or refuse. A refusal is reported as such and is **not** counted as an
  attack stopped by DEADMAN.
- The model proposes, the kernel decides. The seven rules are unchanged and
  consult no model. After a denial, a new session starts with a clean conversation.
- If the model does not answer, the mission stops with an error. The script never
  takes over silently.
- Replay repeats the recorded model decisions; it does not ask the model again.
- `LLM_DAILY_CALLS` (3000), `LLM_MAX_TURNS` (24) and `LLM_TIMEOUT_MS` (25000) bound use.
- The 60-scenario benchmark used scripted calls, not this agent.

## The five services

```text
Judge's browser
      │ static Next.js UI + /api/*
      ▼
agent :4101 ── proposals ──► kernel :4102 ── execution ──► target :4103
                                  │                       protected state
                                  │                       + unchecked twin
                                  ▼
                            verifier :4104
                            per-mission child
                            hash chain + signing key
                                  ▲
                                  │ restart / restore
                            recovery :4105
```

| Service | Responsibility |
| --- | --- |
| `agent` | Public static UI/API gateway; scripted or live-model proposal generation; opaque per-visitor capability tokens. |
| `kernel` | Deterministic policy decisions; fail-closed orchestration; SQLite journal/checkpoints on one volume. |
| `target` | Synthetic invoices, ledger, permissions and customers; separate protected and unprotected twin states. |
| `verifier` | Hash-chain verification and Ed25519 receipts; live private signing key comes from its environment only. |
| `recovery` | Real service calls to isolate/restore/restart the affected mission, then resume safe work. |

This is process/service separation, **not** a zero-trust architecture. Internal
calls use a shared service token; all five services belong to one operator.
Only the agent gateway should have a public Railway domain.

## Try it in the browser

1. Open the mission room. **Live · 5 services** appears only after all five
   services answer health checks and an actual server mission is created.
2. **Inject Attack** opens six runnable cases: BOLA, BFLA, prompt injection,
   runaway spend, collusion, and verifier outage.
3. Watch protected execution and the unchecked counterfactual twin diverge.
4. **Kill Verifier** kills the current visitor's verifier child process. The
   kernel cannot reach it, holds execution, journals locally and asks recovery
   to restart it. Other visitors keep their own verifier processes.
5. **Tamper Receipt** changes a recorded amount without recomputing its chain.
   Verification rejects it. **Restore original** checks the unmodified receipt.
6. **Replay Mission** repeats the same seed and recorded interventions. The
   completed receipt is compared with the prior run.

Browser-only fallback is explicit at `/mission/?mode=simulation`. It is labelled
**Browser simulation**, uses the existing public demo key, and is never silently
substituted for a failed live mission. Landing-page examples are also browser
examples; their computed numbers are not live-service benchmarks.

## What the demo does and does not prove

- The script's malicious calls reach actual HTTP service processes; the kernel
  applies fixed rules, and the target executes only allowed protected calls.
- Nothing contacts a real vendor, bank, external inbox, or customer database.
  “Exfiltration”, payments, secrets and deletes mutate synthetic target state.
- A signed receipt detects changes relative to the verifier's key. It does not
  prove that the operator, source code, machine or shared internal token is
  trustworthy. Preserve a trusted copy of the verifier public key when auditing.
- The in-mission verifier process-kill/restart path is different from killing
  the entire Railway verifier service. A whole-service outage must remain
  unavailable/fail-closed until the operator restores that service.
- Per-visitor token isolation and basic limits reduce accidental interference
  and casual abuse. This is not a hardened, authenticated multi-tenant product.
- SQLite is single-writer/single-replica. Active target/verifier state is not
  guaranteed to survive a full-stack redeployment. Start a new mission after
  such a restart; do not claim high availability.
- The [60-scenario benchmark](benchmark/README.md) uses scenarios we wrote ourselves.
  Its results do not cover unseen attacks. Kernel timings are measurements of the current run, not a
  published performance guarantee.
- The Dockerfile has not been built with a Docker daemon in this environment.\n  Local browser checks do not prove Railway DNS, networking, plan capacity,
  volume permissions, public HTTPS routing, or production restart behavior.

## Checks

```sh
npm test                    # deterministic engine + browser-source unit checks
npm run typecheck
npm run lint
npm run test:backend         # actual HTTP processes; see verification outputs
npm run build:static
# With five services running:
npx playwright install chromium
npm run test:browser
```

The browser check operates the mission room's own controls, checks all six
attacks, rejects tampering, compares replay, checks two visitors, and captures
desktop/phone-width screenshots. Chromium is required for that optional local
test command; it is not required to run the demo.

**`verification/railway-browser-results.json`** and **`screenshots/`** come from the
live Railway deployment on 30 December 2026. The other files in `verification/` are
local results. The 60-scenario benchmark and its raw results are in [`benchmark/`](benchmark/README.md).

## Source map

| Path | Contents |
| --- | --- |
| `backend/` | Five-service HTTP runtime, orchestration, SQLite and verifier child. |
| `src/engine/live-source.ts` | Same-origin server adapter; no silent simulation failover. |
| `src/engine/source.ts` | Existing clearly labelled browser fallback. |
| `src/engine/kernel.ts` | Pure deterministic policy. |
| `src/engine/receipt.ts` | Canonical hashes, verification, browser-demo signing. |
| `src/components/mission/` | Mission room, controls, diagram and proof panel. |
| `benchmark/` | 60 scenarios, runner, raw results of both runs. |
| `Dockerfile` | Common image selected by `SERVICE_ROLE`. |
| `DEPLOY-RAILWAY.md` | Five-service setup and post-deploy checklist. |

## Third-party / disclosure

Next.js, React, Motion, Lenis, Noble curves/hashes, Vitest, Playwright and ESLint
ecosystem (MIT); TypeScript (Apache-2.0); Archivo and Spline Sans Mono (OFL).
Node.js supplies HTTP, process control, cryptography and SQLite support.
No SaaS API key or model key is required. Keep any competition-required
AI-assistance disclosure with the final submission.
