const labels = new Map([
  ["login", "登录"],
  ["create_user", "创建用户"],
  ["delete_user", "停用用户"],
  ["change_role", "修改角色"],
  ["create_record", "创建史事"],
  ["update_record", "更新史事"],
  ["delete_record", "删除史事"],
  ["submit_review", "提交审核"],
  ["approve_record", "审核通过"],
  ["reject_record", "审核驳回"],
  ["create_character", "创建人物"],
  ["update_character", "更新人物"],
  ["delete_character", "删除人物"],
  ["create_material", "登记素材"],
  ["change_access_level", "调整访问等级"],
  ["update_material", "修改素材"],
  ["delete_material", "删除素材"],
  ["attach_material_file", "存入受控文本附件"],
  ["detach_material_file", "移除受控文本附件"],
  ["update_material_decision", "更新投稿采纳结果"],
  ["update_config", "更新系统配置"],
]);

export const auditActionOptions = [...labels.entries()] as const;

export function auditActionLabel(action: string) {
  return labels.get(action) ?? "其他操作";
}

const roleNames: Record<string, string> = {
  user: "普通用户",
  MaterialCollector: "执书委员",
  DraftWriter: "执笔委员",
  Reviewer: "审定委员",
  SupervisorGeneral: "总监制委员",
  DeputySupervisor: "总副监制委员",
  Chairperson: "主任委员",
  ExecutiveDeputyChair: "常务副主任委员",
};
const basisNames: Record<string, string> = {
  self_downgrade: "本人仅可降低访问等级",
  chairperson_management: "主任委员管理权限",
  executive_deputy_without_chair: "常务副主任管理非主任账号",
  lower_tier_management: "仅可管理较低职务账号",
};
export function personnelAuditSummary(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (
      !value ||
      value.schema !== "personnel-change/v1" ||
      !value.basis ||
      !Number.isSafeInteger(value.basis.revision) ||
      typeof value.basis.rule !== "string" ||
      !Object.hasOwn(basisNames, value.basis.rule)
    )
      return null;
    const label = (v: unknown): string | undefined =>
      value.field === "role" &&
      typeof v === "string" &&
      Object.hasOwn(roleNames, v)
        ? roleNames[v]
        : value.field === "access_level" &&
            typeof v === "number" &&
            Number.isInteger(v) &&
            v >= 0 &&
            v <= 5
          ? "Lv." + v
          : undefined;
    const before = label(value.before),
      after = label(value.after);
    if (!before || !after) return null;
    return {
      field: value.field === "role" ? "管理角色" : "内容访问等级",
      change: before + " → " + after,
      basis: basisNames[value.basis.rule],
      revision: value.basis.revision,
    };
  } catch {
    return null;
  }
}
