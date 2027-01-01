import { z } from "zod/mini";
import { serviceForSlug, serviceForType, serviceHref } from "./rights-services";
import { createApiClient, type ApiClient } from "@/api/client";

export const issueTypes = [
  {
    id: "record_access",
    name: "查询涉及本人的史事",
    description: "查阅与本人有关的史事。",
    category: "rights",
    fields: [["scope", "查阅范围"]],
  },
  {
    id: "record_objection",
    name: "提出史事异议",
    description: "对史事真实性、准确性或表达方式提出异议。",
    category: "rights",
    fields: [
      ["disputed_content", "争议内容"],
      ["objection_reason", "异议理由"],
      ["objection_type", "异议类型"],
    ],
  },
  {
    id: "record_correction",
    name: "申请事实更正",
    description: "申请更正不准确的记载或补充有关内容。",
    category: "rights",
    fields: [
      ["original_content", "原记载内容"],
      ["proposed_correction", "建议更正内容"],
      ["correction_reason", "更正理由"],
      ["factual_basis", "事实依据"],
    ],
  },
  {
    id: "privacy",
    name: "申请隐私保护",
    description: "申请匿名化、限制公开范围或必要保护措施。",
    category: "rights",
    fields: [
      ["personal_information", "涉及的个人信息"],
      ["protection_measure", "申请采取的保护措施"],
      ["related_page", "涉及的史事或页面"],
      ["additional_notes", "补充说明"],
    ],
  },
  {
    id: "record_deletion",
    name: "申请史事删除",
    description: "申请删除不适宜继续保存或公开的记载。",
    category: "rights",
    fields: [["deletion_scope", "涉及的删除范围"]],
  },
  {
    id: "other_rights",
    name: "其他权利保障事项",
    description: "提出其他依法享有的权利保障请求。",
    category: "rights",
    fields: [["subject", "其他事项主题"]],
  },
  {
    id: "record_report",
    name: "举报违规史事",
    description: "反映涉嫌虚假记载、侮辱丑化、侵犯隐私等情况。",
    category: "supervision",
    fields: [
      ["reported_object", "举报对象"],
      ["alleged_behavior", "涉嫌违规行为"],
      ["report_category", "监督举报分类"],
      ["related_persons", "相关人员或史事"],
    ],
  },
  {
    id: "staff_report",
    name: "举报职员违规",
    description: "反映涉嫌滥用职权或违反编纂规范的行为。",
    category: "supervision",
    fields: [
      ["reported_object", "举报对象"],
      ["alleged_behavior", "涉嫌违规行为"],
      ["report_category", "监督举报分类"],
      ["related_persons", "相关人员或史事"],
    ],
  },
  {
    id: "complaint",
    name: "提出投诉",
    description: "反映编纂工作、服务及事项办理中的问题。",
    category: "supervision",
    fields: [["complaint_object", "投诉对象"]],
  },
  {
    id: "appeal",
    name: "提出申诉",
    description: "对已有处理决定提出异议及复核请求。",
    category: "supervision",
    fields: [
      ["original_case_id", "关联原办理事项编号"],
      ["appeal_reason", "申诉理由"],
    ],
  },
] as const;

export type IssueType = (typeof issueTypes)[number]["id"];
export const issueType = (value: string | null | undefined): IssueType | "" =>
  value === "privacy_protection"
    ? "privacy"
    : issueTypes.some((item) => item.id === value)
      ? (value as IssueType)
      : "";
export const supervisionType = (type: IssueType | "") =>
  issueTypes.some(
    (item) => item.id === type && item.category === "supervision",
  );
export function ticketHref(type: IssueType | "" = "", record?: number) {
  const service = serviceForType(type);
  if (service) return serviceHref(service.slug, record);
  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (record) params.set("record", String(record));
  return `/rights/${supervisionType(type) ? "report" : "ticket"}${params.size ? `?${params}` : ""}`;
}
export const caseIdPattern = /^QR-[a-f0-9]{32}$/;
export const reportCategories = [
  ["charter_violation", "违反编纂宪章"],
  ["rights_violation", "侵犯相关人员权益"],
  ["editorial_misconduct", "违规编纂或传播史事"],
  ["abuse_of_authority", "不当使用管理权限"],
  ["rights_handling_misconduct", "权利保障事务处理不当"],
  ["other", "其他需要委员会调查的事项"],
] as const;
export const issueName = (value: string, formKind?: string | null) =>
  (formKind ? serviceForSlug(formKind)?.title : undefined) ??
  issueTypes.find((item) => item.id === value)?.name ??
  "权利保障事项";

export function caseFieldLabels(
  type: string,
  formKind?: string | null,
): readonly (readonly [string, string])[] {
  const existing = issueTypes.find((item) => item.id === type)?.fields ?? [];
  const labels: Record<string, readonly (readonly [string, string])[]> = {
    objection: [["factual_basis", "相关事实及证据"]],
    anonymize: [
      ["suggested_alias", "建议称谓"],
      ["related_content", "需要处理的关联内容"],
    ],
    restrict: [
      ["desired_scope", "希望限制的公开范围"],
      ["urgent_risk", "紧急权益风险"],
    ],
    delete: [["deletion_detail", "涉及的删除内容"]],
    review: [["decision_objection", "对原处理决定的异议"]],
    "withdraw-consent": [
      ["consent_subject", "涉及人员及监护关系线索"],
      ["consent_reference", "原同意事项"],
      ["withdrawal_scope", "拟撤销范围"],
      ["additional_notes", "核查说明"],
    ],
  };
  return [...existing, ...(labels[formKind ?? ""] ?? [])];
}

export function recordId(value: string | null): number | undefined {
  if (!value || !/^[1-9][0-9]*$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

export const noticeSchema = z.looseObject({
  open: z.boolean(),
  notice_version: z.string(),
  privacy_notice: z.string(),
  types: z.array(
    z.looseObject({ id: z.string(), name: z.string(), category: z.string() }),
  ),
  attachments: z.object({
    max_count: z.number(),
    max_bytes: z.number(),
    types: z.array(z.string()),
  }),
  anonymous_submission_enabled: z.boolean(),
  anonymous_guardian_submission_enabled: z.optional(z.boolean()),
  tracking_enabled: z.boolean(),
  guardian_consent_enabled: z.optional(z.boolean()),
  confirmed_contact: z.optional(z.nullable(z.string())),
});
export type RightsNotice = z.infer<typeof noticeSchema>;

const caseSummarySchema = z.looseObject({
  case_id: z.string(),
  type: z.string(),
  form_kind: z.nullish(z.string()),
  status: z.string(),
  created_at: z.string(),
  updated_at: z.optional(z.string()),
  display_status: z.optional(z.string()),
  disposition: z.optional(z.nullable(z.string())),
});

const attachmentSchema = z.looseObject({
  id: z.union([z.string(), z.number()]),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
});

export const caseSchema = z.looseObject({
  case_id: z.string(),
  type: z.string(),
  form_kind: z.nullish(z.string()),
  status: z.string(),
  created_at: z.string(),
  updated_at: z.optional(z.string()),
  display_status: z.optional(z.string()),
  disposition: z.optional(z.nullable(z.string())),
  record_id: z.optional(z.nullable(z.number())),
  related_matter: z.optional(z.nullable(z.string())),
  description: z.optional(z.nullable(z.string())),
  requested_action: z.optional(z.nullable(z.string())),
  fields: z.optional(
    z.object({
      scope: z.optional(z.string()),
      disputed_content: z.optional(z.string()),
      objection_reason: z.optional(z.string()),
      original_content: z.optional(z.string()),
      proposed_correction: z.optional(z.string()),
      personal_information: z.optional(z.string()),
      protection_measure: z.optional(z.string()),
      deletion_scope: z.optional(z.string()),
      reported_object: z.optional(z.string()),
      alleged_behavior: z.optional(z.string()),
      complaint_object: z.optional(z.string()),
      original_case_id: z.optional(z.string()),
      appeal_reason: z.optional(z.string()),
      objection_type: z.optional(z.string()),
      correction_reason: z.optional(z.string()),
      factual_basis: z.optional(z.string()),
      related_page: z.optional(z.string()),
      additional_notes: z.optional(z.string()),
      subject: z.optional(z.string()),
      report_category: z.optional(z.string()),
      related_persons: z.optional(z.string()),
      suggested_alias: z.optional(z.string()),
      related_content: z.optional(z.string()),
      desired_scope: z.optional(z.string()),
      urgent_risk: z.optional(z.string()),
      deletion_detail: z.optional(z.string()),
      decision_objection: z.optional(z.string()),
      consent_subject: z.optional(z.string()),
      consent_reference: z.optional(z.string()),
      withdrawal_scope: z.optional(z.string()),
    }),
  ),
  feedback: z.optional(z.nullable(z.string())),
  timeline: z.array(
    z.looseObject({
      status: z.string(),
      created_at: z.string(),
      message: z.optional(z.nullable(z.string())),
    }),
  ),
  attachments: z.array(attachmentSchema),
  revision: z.number(),
  supplements_allowed: z.optional(z.boolean()),
  guardian_reverification_required: z.optional(z.boolean()),
});
export type CaseDetail = z.infer<typeof caseSchema>;

export const casesSchema = z.looseObject({
  items: z.array(caseSummarySchema),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
});

export const receiptSchema = z.looseObject({
  case_id: z.string(),
  status: z.string(),
  receipt_token: z.string(),
  type: z.optional(z.string()),
  display_status: z.optional(z.string()),
  disposition: z.optional(z.nullable(z.string())),
  created_at: z.string(),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const guardianVerificationSchema = z.object({ valid: z.literal(true) });

export const actionSchema = z.looseObject({
  case_id: z.string(),
  status: z.string(),
});

export const guestRequest: ApiClient["request"] = createApiClient().request;
// Anonymous submissions and explicitly supplied receipt credentials are
// separate from account sessions, including same-origin cookies.
export const credentiallessRightsRequest: ApiClient["request"] =
  createApiClient({
    fetcher: (input, init) =>
      globalThis.fetch(input, { ...init, credentials: "omit" }),
  }).request;

export function post(body: unknown, idempotencyKey?: string): RequestInit {
  return {
    method: "POST",
    body: JSON.stringify(body),
    ...(idempotencyKey
      ? { headers: { "Idempotency-Key": idempotencyKey } }
      : {}),
  };
}

export function newReceiptToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function isReceiptToken(value: string) {
  return /^[a-f0-9]{64}$/.test(value);
}

export const statusLabel = (status: string) =>
  ({
    submitted: "已提交",
    pending: "待受理",
    accepted: "已受理",
    processing: "办理中",
    supplement: "待补充材料",
    execution: "待执行",
    feedback: "待反馈",
    closed: "已办结",
    withdrawn: "已撤回",
    rejected: "不予受理",
    not_accepted: "不予受理",
  })[status] ?? "状态待核实";

export function displayTime(value: string) {
  const parsed = new Date(
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? value.replace(" ", "T") + "Z"
      : value,
  );
  return Number.isNaN(parsed.getTime())
    ? "时间待核实"
    : parsed.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
}

export function safeError(error: unknown) {
  // Avoid rendering arbitrary server bodies which could contain sensitive material.
  const status =
    error && typeof error === "object" && "status" in error
      ? error.status
      : undefined;
  if (status === 429) return "请求过于频繁，请稍后重试。";
  if (status === 401 || status === 403 || status === 404)
    return "无法访问或提交此事项，请核对凭证与当前受理条件。";
  if (status === 409) return "事项状态或请求已变化，请核对后重试。";
  if (status === 400) return "提交内容未通过校验，请检查各项信息。";
  if (status === 503) return "当前办理服务暂不可用，请稍后重试。";
  return "请求未能确认，请检查网络后重试。";
}

export function validateFiles(
  files: File[],
  limits: RightsNotice["attachments"],
) {
  if (files.length > limits.max_count)
    return `最多添加 ${limits.max_count} 个附件。`;
  if (
    files.some(
      (file) =>
        !limits.types.includes(file.type) ||
        !file.size ||
        file.size > limits.max_bytes,
    )
  ) {
    return "附件类型或大小不符合办理入口规定，请重新选择。";
  }
  return "";
}

export async function encodeFiles(files: File[]) {
  return Promise.all(
    files.map(async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      return { name: file.name, mime: file.type, data_base64: btoa(binary) };
    }),
  );
}
