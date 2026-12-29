import { z } from "zod/mini";

export const kinds = { announcement: "公告", document: "文件" } as const;
export type PublicationKind = keyof typeof kinds;
export const statuses = {
  draft: "草稿",
  pending_review: "待审核",
  approved: "已审核通过",
  rejected: "已退回",
  scheduled: "定时发布",
  published: "已发布",
  withdrawn: "已撤回",
  archived: "已归档",
} as const;
export const effects = {
  not_effective: "未生效",
  effective: "有效",
  suspended: "中止",
  repealed: "废止",
  expired: "失效",
  revised: "已修订",
  not_applicable: "不适用",
} as const;
export const visibilities = {
  public: "公开",
  authenticated: "已登录账户",
  class_member: "已认证班级成员",
  committee: "编委会成员",
  explicit: "指定账户",
} as const;
export const relationKinds = {
  clause: "宪章条款",
  record: "史事",
  document: "文件",
  announcement: "公告",
} as const;
export const relationTypes = {
  references: "引用",
  amends: "修订",
  repeals: "废止",
  corrects: "更正",
  implements: "实施",
  related: "相关",
} as const;
export const actionLabels = {
  submit: "提交审核",
  approve: "审核通过",
  reject: "退回修改",
  publish: "正式发布",
  schedule: "定时发布",
  cancel_schedule: "取消定时发布",
  correct: "发起更正",
  withdraw: "撤回发布",
  archive: "归档",
  suspend: "中止效力",
  repeal: "废止效力",
  restore_effect: "恢复效力",
  revise: "发起修订",
  pin: "置顶",
  unpin: "取消置顶",
} as const;
export type PublicationAction = keyof typeof actionLabels;
export const formalActions = new Set<PublicationAction>([
  "publish",
  "schedule",
  "withdraw",
  "archive",
  "suspend",
  "repeal",
  "restore_effect",
  "revise",
  "pin",
  "unpin",
]);
const id = z.string().check(z.minLength(1));
const positive = z.int().check(z.positive());
const revision = z.int().check(z.nonnegative());
const nullable = z.nullable(z.string());
export const kindSchema = z.enum(["announcement", "document"]);
export const statusSchema = z.enum(
  Object.keys(statuses) as [
    keyof typeof statuses,
    ...(keyof typeof statuses)[],
  ],
);
export const effectSchema = z.enum(
  Object.keys(effects) as [keyof typeof effects, ...(keyof typeof effects)[]],
);
export const visibilitySchema = z.enum(
  Object.keys(visibilities) as [
    keyof typeof visibilities,
    ...(keyof typeof visibilities)[],
  ],
);
export const relationSchema = z.object({
  kind: z.enum(
    Object.keys(relationKinds) as [
      keyof typeof relationKinds,
      ...(keyof typeof relationKinds)[],
    ],
  ),
  target_id: id,
  label: z.optional(z.nullable(z.string())),
  relation_type: z.optional(
    z.enum(
      Object.keys(relationTypes) as [
        keyof typeof relationTypes,
        ...(keyof typeof relationTypes)[],
      ],
    ),
  ),
});
export const attachmentSchema = z.object({
  id,
  filename: z.string(),
  mime: z.string(),
  size: revision,
});
export const capabilitiesSchema = z.object({
  create: z.boolean(),
  manage_categories: z.boolean(),
  publish_enabled: z.boolean(),
});
export const publicationSchema = z.object({
  id,
  kind: kindSchema,
  title: z.string(),
  number: nullable,
  summary: z.string(),
  body: z.string(),
  category_id: z.nullable(id),
  category_name: z.nullable(z.string()),
  issuer: z.string(),
  signatory: z.nullable(z.string()),
  issue_date: nullable,
  effective_from: nullable,
  expires_at: nullable,
  visibility: visibilitySchema,
  effect_applicable: z.boolean(),
  audience_user_ids: z.array(positive),
  important: z.boolean(),
  pinned: z.boolean(),
  status: statusSchema,
  effect_status: effectSchema,
  publish_at: nullable,
  published_at: nullable,
  revision,
  attachments: z.array(attachmentSchema),
  relations: z.array(relationSchema),
  allowed_actions: z.array(z.string()),
});
export type Publication = z.infer<typeof publicationSchema>;
export type PublicationRelation = z.infer<typeof relationSchema>;
export const publicationSummarySchema = z.object({
  id,
  kind: kindSchema,
  title: z.string(),
  number: nullable,
  category_id: z.nullable(id),
  category_name: z.nullable(z.string()),
  issuer: z.string(),
  visibility: visibilitySchema,
  status: statusSchema,
  effect_status: effectSchema,
  publish_at: nullable,
  published_at: nullable,
  revision,
  important: z.boolean(),
  pinned: z.boolean(),
});
export const publicationListSchema = z.object({
  items: z.array(publicationSummarySchema),
  total: revision,
  page: positive,
  page_size: positive,
  capabilities: capabilitiesSchema,
});
export const categorySchema = z.object({
  id,
  kind: kindSchema,
  name: z.string(),
  revision,
  active: z.boolean(),
  allowed_actions: z.array(z.string()),
});
export type PublicationCategory = z.infer<typeof categorySchema>;
export const categoryListSchema = z.object({ items: z.array(categorySchema) });
export const versionListSchema = z.object({
  items: z.array(
    z.object({
      version_id: id,
      revision,
      created_at: z.string(),
      action: z.string(),
      snapshot: z.object({
        title: z.string(),
        body: z.string(),
        status: statusSchema,
        effect_status: effectSchema,
      }),
    }),
  ),
});
export const auditListSchema = z.object({
  items: z.array(
    z.object({
      id: z.union([id, positive]),
      action: z.string(),
      actor_id: z.nullable(positive),
      at: z.string(),
      reason: nullable,
      authority_reference: z.optional(nullable),
      revision,
    }),
  ),
});
export const downloadSchema = z.object({
  id,
  filename: z.string(),
  mime: z.string(),
  size: revision,
  data_base64: z.string(),
});
export const summarySchema = z.object({
  counts: z.object({
    announcement: z.record(z.string(), revision),
    document: z.record(z.string(), revision),
  }),
  recent: z.array(publicationSummarySchema),
  capabilities: capabilitiesSchema,
});
export const noticeSchema = z.object({
  id,
  kind: kindSchema,
  title: z.string(),
  summary: z.string(),
  published_at: z.string(),
  read_at: nullable,
  important: z.boolean(),
});
export const noticesSchema = z.object({
  items: z.array(noticeSchema),
  total: revision,
  page: positive,
  page_size: positive,
});
export const markReadSchema = z.object({ id, read_at: z.string() });
export const adminRoot = "/api/publications/admin";
export const categoriesPath = adminRoot + "/categories";
export const kindPath = (kind: PublicationKind) => adminRoot + "/" + kind;
export const recordPath = (kind: PublicationKind, id: string) =>
  kindPath(kind) + "/" + encodeURIComponent(id);
export const publicPath = (kind: PublicationKind, id: string) =>
  (kind === "document" ? "/announcements/documents/" : "/announcements/") +
  encodeURIComponent(id);
export const adminTab = (kind: PublicationKind) =>
  kind === "document" ? "documents" : "announcements";
export function displayDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString("zh-CN");
}
export function hasAction(row: Publication, action: string) {
  return row.allowed_actions.includes(action);
}
