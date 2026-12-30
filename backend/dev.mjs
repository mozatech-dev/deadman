import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

// No Next server and no browser-based Mission: exactly five service parents.
const here = fileURLToPath(new URL(".", import.meta.url));
const roles = ["agent", "kernel", "target", "verifier", "recovery"];
const shared = process.env.INTERNAL_TOKEN ?? randomBytes(32).toString("hex");
const key = process.env.VERIFIER_SIGNING_KEY ?? randomBytes(32).toString("hex");
const base = { ...process.env, INTERNAL_TOKEN: shared };
delete base.VERIFIER_SIGNING_KEY;
delete base.PORT;
delete base.SERVICE_ROLE;
if (!process.env.VERIFIER_SIGNING_KEY) console.log("Development only: ephemeral random signing key; it is passed ONLY to verifier and changes on launcher restart.");
const children = roles.map((role, i) => spawn(process.execPath, ["--import", "tsx", "service.ts"], {
  cwd: here,
  env: { ...base, SERVICE_ROLE: role, PORT: String(4101 + i), ...(role === "verifier" ? { VERIFIER_SIGNING_KEY: key } : {}) },
  stdio: "inherit",
}));
console.log("DEADMAN: http://127.0.0.1:4101  · five parents on 4101–4105 · synthetic company / scripted agent");
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  const timer = setTimeout(() => { for (const child of children) child.kill("SIGKILL"); process.exit(code); }, 2000);
  Promise.all(children.map((child) => child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r)))).then(() => { clearTimeout(timer); process.exit(code); });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
for (const child of children) {
  child.on("error", (e) => { console.error("Service failed to start:", e.message); stop(1); });
  child.on("exit", (code, signal) => { if (!stopping) { console.error(`Service exited (${code ?? signal}); stopping all five`); stop(1); } });
}
