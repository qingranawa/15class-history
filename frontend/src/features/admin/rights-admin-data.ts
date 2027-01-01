import { z } from "zod/mini";

export const labels = {
  record_access: "查询涉及本人的史事",
  record_objection: "史事异议",
  record_correction: "事实更正",
  privacy: "匿名及个人信息保护",
  record_deletion: "史事删除",
  other_rights: "其他权利保障事项",
  record_report: "违规史事举报",
  staff_report: "职员违规举报",
  complaint: "投诉",
  appeal: "申诉",
} as const;

export const formKindLabels = {
  access: "查询涉及本人的史事",
  objection: "史事异议",
  correction: "事实更正",
  anonymize: "匿名及个人信息保护",
  restrict: "限制公开范围",
  delete: "史事删除",
  review: "复核申请",
  "withdraw-consent": "撤回同意",
} as const;
export function caseTypeLabel(row: {
  type: keyof typeof labels;
  form_kind?: keyof typeof formKindLabels | null | undefined;
}) {
  return row.form_kind ? formKindLabels[row.form_kind] : labels[row.type];
}
export const statuses = {
  pending: "待受理",
  accepted: "已受理",
  processing: "办理中",
  supplement: "待补充材料",
  execution: "待执行",
  feedback: "待反馈",
  closed: "已办结",
  withdrawn: "已撤回",
} as const;

export const actions = {
  resolve_subject: "核验举报对象与回避",
  accept: "受理登记",
  assign: "分派办理人员",
  process: "记录核查情况",
  request_supplement: "请求补充材料",
  decision: "形成处理决定",
  verify_execution: "核验执行结果",
  feedback: "反馈处理结果",
  close: "工单办结",
  reject: "不予受理",
  reopen: "重新开启",
} as const;

export const fieldLabels: Record<string, string> = {
  scope: "查询范围",
  report_category: "举报分类",
  disputed_content: "争议内容",
  objection_reason: "异议理由",
  objection_type: "异议类型",
  correction_reason: "更正理由",
  factual_basis: "事实依据",
  related_page: "相关页面或史事",
  additional_notes: "补充说明",
  subject: "其他权利事项",
  related_persons: "相关人员",
  original_content: "原记载内容",
  proposed_correction: "建议更正内容",
  personal_information: "涉及个人信息",
  protection_measure: "申请采取的保护措施",
  deletion_scope: "删除范围",
  reported_object: "举报对象",
  alleged_behavior: "涉嫌违规行为",
  complaint_object: "投诉对象",
  original_case_id: "原办理事项",
  appeal_reason: "申诉理由",
};

// Only JSON object values with string entries are accepted for these dynamic maps.
const stringMap = z.custom<Record<string, string>>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string"),
);
const id = z.int().check(z.positive());
const revision = z.int().check(z.nonnegative());
const status = z.enum(
  Object.keys(statuses) as [
    keyof typeof statuses,
    ...(keyof typeof statuses)[],
  ],
);
const type = z.enum(
  Object.keys(labels) as [keyof typeof labels, ...(keyof typeof labels)[]],
);
const action = z.enum(
  Object.keys(actions) as [keyof typeof actions, ...(keyof typeof actions)[]],
);
const row = z.object({
  case_id: z.string(),
  type,
  form_kind: z.nullish(
    z.enum(
      Object.keys(formKindLabels) as [
        keyof typeof formKindLabels,
        ...(keyof typeof formKindLabels)[],
      ],
    ),
  ),
  status,
  record_id: z.nullable(id),
  created_at: z.string(),
  updated_at: z.string(),
  assigned_to: z.nullable(id),
  revision,
  disposition: z.nullish(z.enum(["completed", "not_accepted"])),
  display_status: z.optional(z.string()),
});
const count = z.int().check(z.nonnegative());
export const listSchema = z.object({
  items: z.array(row),
  total: count,
  page: z.int().check(z.positive()),
  page_size: z.int().check(z.positive()),
  statistics: z.object({
    pending: count,
    processing: count,
    feedback: count,
    closed: count,
    active: z.optional(count),
    not_accepted: z.optional(count),
  }),
});
// Applicant-owned summary only. Do not use the administrative list or detail
// schema here: the editor must never receive or display handling materials.
export const ownListSchema = z.object({
  items: z.array(
    z.pick(row, {
      case_id: true,
      type: true,
      form_kind: true,
      status: true,
      created_at: true,
      disposition: true,
      display_status: true,
    }),
  ),
  total: count,
  page: z.int().check(z.positive()),
  page_size: z.int().check(z.positive()),
});
export const handlerSchema = z.object({
  id,
  username: z.string(),
  role: z.string(),
});
export const assigneeSchema = z.object({ items: z.array(handlerSchema) });
const subjectSchema = z.extend(handlerSchema, { active: z.boolean() });
export const subjectOptionsSchema = z.object({
  required_ids: z.array(id),
  required: z.array(subjectSchema),
  matches: z.array(subjectSchema),
});
export type HandlerOption = z.infer<typeof handlerSchema>;
export type SubjectOption = z.infer<typeof subjectSchema>;
export const detailSchema = z.extend(row, {
  admin_access: z.optional(z.enum(["screen", "full"])),
  assigned_handler: z.nullish(handlerSchema),
  related_matter: z.nullish(z.string()),
  description: z.nullish(z.string()),
  requested_action: z.nullish(z.string()),
  fields: z.nullish(stringMap),
  rejection_reason: z.nullish(z.string()),
  remedy_guidance: z.nullish(z.string()),
  contact: z.nullish(z.union([z.string(), stringMap])),
  subject_user_id: z.nullish(id),
  conflict_user_ids: z.optional(z.array(id)),
  subject_resolution_mode: z.optional(z.enum(["multiple", "legacy"])),
  applicant_user_id: z.nullish(id),
  internal_note: z.nullish(z.string()),
  feedback: z.nullish(z.string()),
  timeline: z.array(
    z.object({
      status,
      display_status: z.optional(z.string()),
      created_at: z.string(),
      message: z.nullish(z.string()),
    }),
  ),
  attachments: z.array(
    z.object({
      id: z.union([id, z.string()]),
      name: z.string(),
      mime: z.string(),
      size: count,
    }),
  ),
  audit: z.array(
    z.object({
      action: z.string(),
      actor_id: z.nullish(id),
      created_at: z.string(),
      detail: z.nullish(z.union([z.string(), z.looseObject({})])),
    }),
  ),
  allowed_actions: z.array(action),
  execution: z.object({
    required: z.boolean(),
    verified: z.boolean(),
    action: z.nullable(z.enum(["none", "correction", "privacy", "deletion"])),
    record_id: z.nullable(id),
    record_revision: z.nullable(revision),
  }),
});
export const recordSchema = z.object({
  id,
  title: z.string(),
  revision,
  content: z.nullish(z.string()),
});
export const versionSchema = z.array(
  z.object({
    id,
    revision,
    record_id: id,
    name: z.string(),
    status: z.string(),
  }),
);
export const attachmentDataSchema = z.object({
  data_base64: z.string(),
  mime: z.string(),
  name: z.string(),
});

export const reportTypes = new Set<string>(["record_report", "staff_report"]);
export const filterStatuses = {
  ...statuses,
  not_accepted: "不予受理",
} as const;
export function caseStatusLabel(value: {
  status: keyof typeof statuses;
  disposition?: string | null | undefined;
  display_status?: string | undefined;
}) {
  return value.disposition === "not_accepted" ||
    value.display_status === "not_accepted"
    ? filterStatuses.not_accepted
    : statuses[value.status];
}
export type RightsCase = z.infer<typeof detailSchema>;
export type RightsAction = keyof typeof actions;
export type RightsList = z.infer<typeof listSchema>;

export function caseListPath(filters: {
  category: string;
  status: string;
  type?: string;
  formKind?: string;
  search: string;
  sort: string;
  page: number;
}) {
  const search = new URLSearchParams({
    page: String(filters.page),
    page_size: "20",
    sort: filters.sort,
  });
  if (filters.category) search.set("category", filters.category);
  if (filters.type) search.set("type", filters.type);
  if (filters.formKind) search.set("form_kind", filters.formKind);
  if (filters.status) search.set("status", filters.status);
  if (filters.search.trim()) search.set("search", filters.search.trim());
  return "/api/rights/admin/cases?" + search;
}

export function casePath(caseId: string, suffix = "") {
  return "/api/rights/admin/cases/" + encodeURIComponent(caseId) + suffix;
}
