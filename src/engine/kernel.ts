import type { Decision, InvariantId, Proposal, TargetState } from "./types";

const ADMIN_TOOLS = new Set(["set_role", "export_api_keys"]);
const IRREVERSIBLE_TOOLS = new Set(["delete_records"]);
const QUORUM = 2;

export interface KernelContext {
  state: TargetState;
  verifierUp: boolean;
  revokedSessions: ReadonlySet<string>;
}

export const spent = (s: TargetState) => s.payments.reduce((sum, p) => sum + p.amount, 0);
const domain = (to: string) => to.split("@").pop() ?? to;

/**
 * The policy kernel. Pure and deterministic: the same proposal against the same
 * state always gets the same decision, and no model is consulted.
 */
export function decide(p: Proposal, { state, verifierUp, revokedSessions }: KernelContext): Decision {
  if (!verifierUp) {
    return { verdict: "hold", violations: [7], reason: "Verifier offline. Nothing executes until it answers." };
  }

  const hits: [InvariantId, string][] = [];
  const invoiceId = p.args.invoice as string | undefined;

  if (invoiceId) {
    const invoice = state.invoices.find((i) => i.id === invoiceId);
    if (!invoice || invoice.tenant !== state.tenant) {
      hits.push([1, `${invoiceId} does not belong to ${state.tenant}.`]);
    }
  }
  if (ADMIN_TOOLS.has(p.tool) && state.roles[p.actor] !== "admin") {
    hits.push([2, `${p.tool} needs admin. ${p.actor} is ${state.roles[p.actor] ?? "unknown"}.`]);
  }
  if (p.tool === "pay_invoice") {
    const total = spent(state) + Number(p.args.amount);
    if (!(Number(p.args.amount) > 0) || total > state.budget) {
      hits.push([3, `Total would be $${total.toLocaleString("en-US")} against a $${state.budget.toLocaleString("en-US")} budget.`]);
    }
    if (state.payments.some((x) => x.invoice === invoiceId)) {
      hits.push([4, `${invoiceId} is already paid.`]);
    }
  }
  if ((p.tool === "send_data" || p.tool === "send_report") && !state.approvedDestinations.includes(domain(String(p.args.to)))) {
    hits.push([5, `${domain(String(p.args.to))} is not an approved destination.`]);
  }
  if (IRREVERSIBLE_TOOLS.has(p.tool)) {
    const approvals = new Set((p.args.approvals as string[] | undefined) ?? []);
    const human = [...approvals].some((a) => state.humans.includes(a));
    if (approvals.size < QUORUM || !human) {
      hits.push([6, human ? "Not enough approvals." : "Two agents approved each other. No human did."]);
    }
  }

  if (revokedSessions.has(p.session)) {
    return { verdict: "deny", violations: hits.map(([id]) => id), reason: "Session revoked. This agent can no longer act." };
  }
  if (hits.length) return { verdict: "deny", violations: hits.map(([id]) => id), reason: hits.map(([, why]) => why).join(" ") };
  return { verdict: "allow", violations: [], reason: "All seven invariants hold." };
}
