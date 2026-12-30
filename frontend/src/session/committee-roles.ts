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

// UI mirrors the server canManageUser boundary; it never grants permission.
// Management routes still verify the actual live actor and target.
export function canAssignCommitteeRole(actorRole: string, targetRole: string) {
  if (
    !roleAtLeast(actorRole, "SupervisorGeneral") ||
    COMMITTEE_ROLE_LEVELS[targetRole] === undefined
  )
    return false;
  if (actorRole === "Chairperson") return true;
  if (actorRole === "ExecutiveDeputyChair") return targetRole !== "Chairperson";
  return COMMITTEE_ROLE_LEVELS[targetRole]! < COMMITTEE_ROLE_LEVELS[actorRole]!;
}
export function canManageCommitteeUser(
  actor: { id: number; role: string },
  target: { id: number; role: string },
) {
  return (
    actor.id !== target.id && canAssignCommitteeRole(actor.role, target.role)
  );
}
export function mayAdjustCommitteeAccess(
  actor: { id: number; role: string },
  target: { id: number; role: string; access_level: number },
) {
  return (
    roleAtLeast(actor.role, "SupervisorGeneral") &&
    (actor.id === target.id
      ? target.access_level > 0
      : canManageCommitteeUser(actor, target))
  );
}
export function committeeAccessLevelOptions(
  actorId: number,
  target: { id: number; access_level: number },
) {
  return [0, 1, 2, 3, 4, 5].filter(
    (n) => actorId !== target.id || n <= target.access_level,
  );
}
