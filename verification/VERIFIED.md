# Local verification — 30 December 2026

Test environment: Node.js 22.23.5 on a Linux worker; Chromium through Playwright.
Company state, attack script and monetary loss figures are Simulation.

## Passed

- Original deterministic engine: **16/16**.
- Live browser-source adapter: **6/6** (including health gating, no silent
  fallback, offline errors and runtime errors).
- Actual five-service backend integration: **11/11**, using HTTP, SQLite and
  real OS child processes, not mocked service functions.
- TypeScript checks for both UI and backend.
- ESLint for source, engine tests and backend. Internal RPC envelopes explicitly
  allow `any`; public input allowlists/validators are tested.
- Next.js static production export.
- Actual Chromium mission-room controls: all **six attacks**, tamper rejection,
  restore, deterministic replay, Kill Verifier fail-closed/recovery, and
  isolation of a second simultaneous visitor.
- Browser offline state and explicit labelled simulation fallback.
- Desktop 1440×1080, phone-width 390, and 320px layout captures; no horizontal
  overflow at 320px and no browser page errors in the tested flows.
- Persisted interrupted kernel records do not consume new-boot live capacity
  or authorize stale grants. Explicit close releases the visitor token,
  SQLite mission row and real verifier child.
- Unauthenticated shallow `/health` works on every service; internal detailed
  health remains authenticated. Aggregate `/api/health` checks five actual
  service replies.

## Evidence

- `all-checks.log`, `lint.log`, `static-build.log`
- `backend-integration.log`
- `browser-check.log`, `browser-results.json`
- `../backend/logs/evidence.json`: six attack chain/state comparison, exact
  receipt replay, kill PID replacement, supervisor 503 and journal flush.
- `../screenshots/mission-live-desktop.png`
- `../screenshots/mission-live-phone.png` (full page)
- `../screenshots/mission-live-phone-viewport.png` (390×844)
- `../screenshots/mission-live-320.png`

## Not proved

- No Railway deployment, account, public domain or repository publication.
- Docker image construction was not run: no Docker daemon is available.
- No Railway private DNS, volume permissions, HTTPS/public-origin or plan
  capacity validation; the deployment guide includes the required live checks.
- No whole-system restart continuity or horizontal scaling guarantee.
- No load test (the later 60-scenario benchmark is in `../benchmark/`), Safari, Firefox or physical
  Android-device test. Phone screenshots use Chromium viewport emulation.

This is local functional evidence, not a performance benchmark or a claim that
the system has passed a professional security audit.
