const staff = new Set([
  "MaterialCollector", "DraftWriter", "Reviewer", "SupervisorGeneral",
  "DeputySupervisor", "Chairperson", "ExecutiveDeputyChair",
]);
export function isStaffRole(role: string) { return staff.has(role); }
