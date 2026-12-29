import { z } from "zod/mini";

export const commentStatus = z.enum([
  "pending",
  "approved",
  "rejected",
  "withdrawn",
]);
export const commentStatuses = {
  pending: "待审核",
  approved: "已公开",
  rejected: "未通过",
  withdrawn: "已撤回",
} as const;
const id = z.string().check(z.regex(/^RC-[a-f0-9]{32}$/));
const revision = z.int().check(z.nonnegative());
const publicFields = {
  id,
  author: z.string(),
  text: z.string(),
  created_at: z.string(),
};
export const publicComment = z.object(publicFields);
export const ownComment = z.object({
  ...publicFields,
  status: commentStatus,
  revision,
  record_id: z.int(),
  updated_at: z.string(),
  reason: z.optional(z.nullable(z.string())),
});
const pagination = {
  total: z.int().check(z.nonnegative()),
  page: z.int().check(z.positive()),
  page_size: z.int().check(z.positive()),
};
export const publicComments = z.object({
  enabled: z.boolean(),
  posting_open: z.boolean(),
  notice_version: z.nullable(z.string()),
  privacy_notice: z.nullable(z.string()),
  items: z.array(publicComment),
  ...pagination,
});
export const ownComments = z.object({
  items: z.array(ownComment),
  ...pagination,
  can_post: z.boolean(),
});
export const commentWithdrawal = z.object({
  id,
  status: z.literal("withdrawn"),
  revision,
});
export const adminComments = z.object({
  items: z.array(z.extend(ownComment, { can_moderate: z.boolean() })),
  ...pagination,
  can_moderate: z.boolean(),
  statistics: z.object({
    pending: z.int(),
    approved: z.int(),
    rejected: z.int(),
    withdrawn: z.int(),
    active: z.int(),
  }),
});
export type OwnComment = z.infer<typeof ownComment>;

export const commentAdminConfig = z.object({
  enabled: z.boolean(),
  posting_open: z.boolean(),
  policy_approved: z.boolean(),
  notice_version: z.nullable(z.string()),
  privacy_notice: z.nullable(z.string()),
  moderation_enabled: z.boolean(),
});
