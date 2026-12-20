import type { SessionIdentity } from "./session-manager";
import { isHighestCommitteeRole } from "./staff-roles";

export { isHighestCommitteeRole } from "./staff-roles";

export const COMMITTEE_ROLE_LEVELS: Readonly<Record<string, number>> =
  Object.freeze({
    user: 0,
    MaterialCollector: 1,
    DraftWriter: 2,
    Reviewer: 3,
    SupervisorGeneral: 4,
    DeputySupervisor: 4,
    Chairperson: 5,
    ExecutiveDeputyChair: 5,
  });

export function roleAtLeast(role: string, minimum: string) {
  const current = COMMITTEE_ROLE_LEVELS[role];
  const required = COMMITTEE_ROLE_LEVELS[minimum];
  return current !== undefined && required !== undefined && current >= required;
}

// Committee authorization can grant full content visibility for management
// without altering the user's separately stored class access level.
export function effectiveContentAccessLevel(
  identity: Pick<SessionIdentity, "role" | "accessLevel">,
) {
  return isHighestCommitteeRole(identity.role) ? 5 : identity.accessLevel;
}

export function recordManagementLevel(
  identity: Pick<SessionIdentity, "role" | "accessLevel">,
) {
  return roleAtLeast(identity.role, "SupervisorGeneral")
    ? 6
    : effectiveContentAccessLevel(identity);
}
