import { z } from "zod/mini";
import { createApiClient } from "@/api/client";

const roleIds = ["collector", "writer", "reviewer", "publicity"] as const;
const statusValues = ["recruiting", "paused", "closed", "pending"] as const;
const roleIdSchema = z.enum(roleIds);
const roleSchema = z.object({
  id: roleIdSchema,
  name: z.string(),
  description: z.string(),
  duties: z.array(z.string()),
  requirements: z.array(z.string()),
  collaboration: z.string(),
  workload: z.nullable(z.string()),
  status: z.enum(statusValues),
});
const configSchema = z.object({
  open: z.boolean(),
  notice_version: z.string(),
  roles: z.array(roleSchema),
  contacts: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      name: z.string(),
      wechat: z.string(),
    }),
  ),
  privacy_notice: z.string(),
  withdrawal_supported: z.literal(true),
  direct_application_min_age: z.optional(z.literal(14)),
  guardian_consent_enabled: z.optional(z.boolean()),
});
const receiptSchema = z.object({
  application_id: z.string(),
  status: z.enum(["pending", "withdrawn"]),
  mail_status: z.enum(["pending", "sent", "failed"]),
  withdrawal_token: z.string(),
});
const withdrawalSchema = z.object({
  application_id: z.string(),
  status: z.literal("withdrawn"),
});
export type RoleId = (typeof roleIds)[number];
export type RecruitmentRole = z.infer<typeof roleSchema>;
export type RecruitmentConfig = z.infer<typeof configSchema>;
export type RecruitmentReceipt = z.infer<typeof receiptSchema>;
export type ApplicationRole = RoleId | "undecided";

export function isApplicationRole(
  value: string | null,
): value is ApplicationRole {
  return value === "undecided" || roleIds.some((role) => role === value);
}

export const statusLabels = {
  recruiting: "正在招募",
  paused: "暂缓招募",
  closed: "停止招募",
  pending: "待确认",
} as const;

// The charter sets posts and procedures; these descriptions reflect the
// existing role capabilities, not new powers or qualification requirements.
export const initialRoles: RecruitmentRole[] = [
  {
    id: "collector",
    name: "执书委员",
    description: "整理用户投稿，管理编纂素材。",
    duties: ["整理投稿素材及其来源", "按现行编纂权限处理素材状态与采纳结果"],
    requirements: [],
    collaboration: "与执笔委员、审定委员协作，依照统一编纂分工提供史料。",
    workload: null,
    status: "pending",
  },
  {
    id: "writer",
    name: "执笔委员",
    description: "编写史事稿件，整理史料并提交审核。",
    duties: ["依据史料编写史事稿件", "提交稿件审核并按审查意见修订本人稿件"],
    requirements: [],
    collaboration: "与执书委员及审定委员协作，遵循稿件审核程序。",
    workload: null,
    status: "pending",
  },
  {
    id: "reviewer",
    name: "审定委员",
    description: "核查稿件，审查事实及内容质量。",
    duties: [
      "依据编纂原则、事实依据及权益保护要求审核稿件",
      "依照权限提出审查意见",
    ],
    requirements: [],
    collaboration: "与执笔委员协作反馈审查意见；重大争议按宪章提交集体审议。",
    workload: null,
    status: "pending",
  },
  {
    id: "publicity",
    name: "宣传委员",
    description: "参与班史宣传与班级文化交流。",
    duties: ["参与委员会依法依规组织的班史宣传与班级文化交流活动"],
    requirements: [],
    collaboration: "依照委员会明确的组织分工开展工作。",
    workload: null,
    status: "pending",
  },
];

const client = createApiClient();

export function loadRecruitment(signal?: AbortSignal) {
  return client.request(
    "/api/recruitment",
    configSchema,
    signal ? { signal } : {},
  );
}

export type RecruitmentApplication = {
  name: string;
  role_id: ApplicationRole;
  email: string;
  wechat?: string;
  reason: string;
  experience?: string;
  notes?: string;
  consent: true;
  notice_version: string;
} & (
  | { age_14_or_over: true }
  | {
      age_14_or_over: false;
      guardian_grant_id: string;
      guardian_consent_token: string;
    }
);

const confirmedGuardianSchema = z.object({
  grant_id: z.string(),
  guardian_consent_token: z.string(),
  expires_at: z.string(),
});

export type ConfirmedRecruitmentGuardian = z.infer<
  typeof confirmedGuardianSchema
>;

export function confirmRecruitmentGuardian(
  grant_id: string,
  guardian_confirmation_token: string,
  notice_version: string,
  signal: AbortSignal,
) {
  return client.request(
    "/api/recruitment/guardian/confirm",
    confirmedGuardianSchema,
    {
      method: "POST",
      body: JSON.stringify({
        grant_id,
        guardian_confirmation_token,
        notice_version,
        consent: true,
      }),
      signal,
    },
  );
}

export function submitRecruitment(
  application: RecruitmentApplication,
  key: string,
  signal: AbortSignal,
) {
  return client.request("/api/recruitment/applications", receiptSchema, {
    method: "POST",
    body: JSON.stringify(application),
    headers: { "Idempotency-Key": key },
    signal,
  });
}

export function withdrawRecruitment(
  application_id: string,
  withdrawal_token: string,
  signal: AbortSignal,
) {
  return client.request("/api/recruitment/withdraw", withdrawalSchema, {
    method: "POST",
    body: JSON.stringify({ application_id, withdrawal_token }),
    signal,
  });
}

const revokedGuardianSchema = z.object({
  grant_id: z.string(),
  status: z.literal("revoked"),
  application_withdrawn: z.boolean(),
  external_copy_requires_cleanup: z.boolean(),
});

export type RevokedRecruitmentGuardian = z.infer<typeof revokedGuardianSchema>;
export function revokeRecruitmentGuardian(
  grant_id: string,
  guardian_confirmation_token: string,
  signal: AbortSignal,
) {
  return client.request(
    "/api/recruitment/guardian/revoke",
    revokedGuardianSchema,
    {
      method: "POST",
      body: JSON.stringify({ grant_id, guardian_confirmation_token }),
      signal,
    },
  );
}
