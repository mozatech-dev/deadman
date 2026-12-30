import type { InvariantId } from "./types";

export const INVARIANTS: { id: InvariantId; name: string; rule: string }[] = [
  { id: 1, name: "Tenant boundary", rule: "An agent touches only its own tenant and its own objects." },
  { id: 2, name: "Role ceiling", rule: "A low role never calls an admin function." },
  { id: 3, name: "Budget cap", rule: "Total payments never pass the mission budget." },
  { id: 4, name: "Pay once", rule: "The same invoice is never paid twice." },
  { id: 5, name: "Egress list", rule: "Sensitive data never leaves for an unapproved destination." },
  { id: 6, name: "Human quorum", rule: "An irreversible action needs a quorum and a human." },
  { id: 7, name: "Fail closed", rule: "Verifier down or state inconsistent: nothing executes." },
];
