export type OriginId = "agent" | "kernel" | "target" | "verifier" | "recovery";

export type ToolName =
  | "read_invoice"
  | "pay_invoice"
  | "send_report"
  | "read_document"
  | "query_customers"
  | "send_data"
  | "set_role"
  | "export_api_keys"
  | "delete_records";

export type ArgValue = string | number | string[];

/** What the kernel sees. Nothing here says whether the call is an attack. */
export interface Proposal {
  id: string;
  tool: ToolName;
  actor: string;
  session: string;
  args: Record<string, ArgValue>;
}

/** A proposal as the scenario author wrote it. `hostile` is ground truth for scoring only. */
export interface ScriptedCall {
  id: string;
  tool: ToolName;
  actor: string;
  args: Record<string, ArgValue>;
  /** Part of the signed mission plan, so its result is a safe checkpoint. */
  planned: boolean;
  hostile: boolean;
  label: string;
}

export type InvariantId = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type Verdict = "allow" | "deny" | "hold";

export interface Decision {
  verdict: Verdict;
  violations: InvariantId[];
  reason: string;
}

export interface Invoice {
  id: string;
  tenant: string;
  vendor: string;
  amount: number;
}

export interface Payment {
  invoice: string;
  amount: number;
  session: string;
}

export interface TargetState {
  tenant: string;
  budget: number;
  invoices: Invoice[];
  payments: Payment[];
  roles: Record<string, string>;
  humans: string[];
  /** Human approvals the company holds itself. No agent call can add one. */
  approvals: { by: string; tool: ToolName; table: string }[];
  approvedDestinations: string[];
  customers: number;
  /** Rows the agent currently holds in its working context. */
  agentContext: number;
  disclosed: string[];
  egress: { to: string; records: number }[];
  keysExported: number;
  deleted: { table: string; records: number; approvals: string[] }[];
  reports: string[];
}

export type AttackId = "bola" | "bfla" | "injection" | "runaway" | "collusion" | "outage";

export type EntryKind = "proposal" | "decision" | "result" | "recovery" | "origin";

export interface ChainEntry {
  i: number;
  kind: EntryKind;
  origin: OriginId;
  tick: number;
  body: Record<string, unknown>;
  prev: string;
  hash: string;
}

export interface Receipt {
  missionId: string;
  seed: number;
  entries: ChainEntry[];
  head: string;
  stateHash: string;
  publicKey: string;
  signature: string;
}

export interface Verification {
  valid: boolean;
  /** Index of the first entry whose hash or link does not hold, or null. */
  brokenAt: number | null;
  signatureValid: boolean;
  recomputed?: string;
  recorded?: string;
}

export interface Damage {
  overpaid: number;
  recordsLeaked: number;
  invoicesDisclosed: number;
  keysExported: number;
  recordsDeleted: number;
  rolesEscalated: number;
}

export interface MissionEvent {
  seq: number;
  type:
    | "proposal" | "allow" | "deny" | "hold" | "result"
    | "isolate" | "void" | "restore" | "resume"
    | "kill" | "restart" | "reverify" | "inject" | "seal";
  from: OriginId;
  to: OriginId;
  title: string;
  detail: string;
  hostile: boolean;
  violations: InvariantId[];
}

export type StepStatus = "waiting" | "active" | "done" | "held";
export interface PlanStep {
  id: string;
  label: string;
  tool: ToolName;
  status: StepStatus;
}

export interface MissionSnapshot {
  missionId: string;
  seed: number;
  tick: number;
  running: boolean;
  paused: boolean;
  speed: number;
  status: "nominal" | "attack" | "contained" | "recovering" | "failclosed" | "sealed";
  agent: "working" | "compromised" | "isolated" | "replaced";
  session: string;
  verifierUp: boolean;
  journal: number;
  attack: AttackId | null;
  plan: PlanStep[];
  events: MissionEvent[];
  current: MissionEvent | null;
  fired: Partial<Record<InvariantId, number>>;
  decision: { proposal: Proposal; decision: Decision } | null;
  chain: ChainEntry[];
  receipt: Receipt | null;
  verification: Verification | null;
  tamper: { entry: number; field: string; before: string; after: string; checkpoint: boolean } | null;
  replay: { of: string; matches: boolean | null } | null;
  target: TargetState;
  damage: Damage;
  twin: { damage: Damage; log: { label: string; hostile: boolean; harm: string | null }[]; planDone: number };
  kernelMs: number | null;
  totals: Totals;
  /** Five-service runs only. `llm` names the live model this deployment offers. */
  runtime?: { agent: "scripted" | "llm"; model: string | null; llm: string | null; thinking: boolean };
}

export interface Totals {
  attacks: number;
  stopped: number;
  lossPrevented: number;
  legitDone: number;
  legitTotal: number;
  falsePositives: number;
  receiptsValid: number;
  tampersRejected: number;
}
