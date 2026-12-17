const staff = new Set([
  "MaterialCollector", "DraftWriter", "Reviewer", "SupervisorGeneral",
  "DeputySupervisor", "Chairperson", "ExecutiveDeputyChair",
]);
export function isStaffRole(role: string) { return staff.has(role); }
export function isHighestCommitteeRole(role: string) {
  return role === "Chairperson" || role === "ExecutiveDeputyChair";
}
export function permissionLabel(role: string, accessLevel: number) {
  return isHighestCommitteeRole(role)
    ? "委员会最高权限"
    : `班级访问等级 Lv.${accessLevel}`;
}
