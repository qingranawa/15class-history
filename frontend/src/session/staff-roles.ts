const staff = new Set([
  "MaterialCollector",
  "DraftWriter",
  "Reviewer",
  "SupervisorGeneral",
  "DeputySupervisor",
  "Chairperson",
  "ExecutiveDeputyChair",
]);
export function isStaffRole(role: string) {
  return staff.has(role);
}
export function isHighestCommitteeRole(role: string) {
  return role === "Chairperson" || role === "ExecutiveDeputyChair";
}
export function permissionLabel(role: string, accessLevel: number) {
  return isHighestCommitteeRole(role)
    ? "委员会最高权限"
    : `班级访问等级 Lv.${accessLevel}`;
}

const roleLabels: Readonly<Record<string, string>> = {
  user: "普通用户",
  MaterialCollector: "执书委员",
  DraftWriter: "执笔委员",
  Reviewer: "审定委员",
  SupervisorGeneral: "总监制委员",
  DeputySupervisor: "总副监制委员",
  Chairperson: "主任委员",
  ExecutiveDeputyChair: "常务副主任委员",
};
export function roleLabel(role: string) {
  return roleLabels[role] ?? "未知角色";
}
