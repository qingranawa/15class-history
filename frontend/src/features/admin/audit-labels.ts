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
  ["create_material", "上传素材"],
  ["update_material", "修改素材"],
  ["delete_material", "删除素材"],
  ["update_material_decision", "更新投稿采纳结果"],
  ["update_config", "更新系统配置"],
]);

export const auditActionOptions = [...labels.entries()] as const;

export function auditActionLabel(action: string) {
  return labels.get(action) ?? "其他操作";
}
