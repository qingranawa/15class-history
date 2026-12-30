import type { IssueType } from "./rights-model";

export const services = [
  {
    slug: "access",
    type: "record_access",
    group: 0,
    title: "申请查阅涉及本人的史事",
    lead: "通过本人身份核验查阅已授权的关联史事；如需额外查阅、身份核验或人工查找，可登记申请。",
    basis: "第十六条（一）、第十七条、第十八条",
    materials:
      "已绑定账户可查询；不能绑定或无法直读时，提供知道的史事线索即可，不必知道史事编号。",
  },
  {
    slug: "objection",
    type: "record_objection",
    group: 0,
    title: "提出史事异议",
    lead: "对史事的真实性、准确性、表达方式或涉及个人权益的记载提出异议。",
    basis: "第十六条（二）、第十七条、第十八条",
    materials:
      "选择可查阅的史事，或提供便于委员会定位的标题、日期或内容线索。相关材料按实际情况提供。",
  },
  {
    slug: "correction",
    type: "record_correction",
    group: 0,
    title: "申请更正或补充",
    lead: "说明原记载、建议修改内容与事实依据，正式修订须经相应审定程序。",
    basis: "第十六条（三）、第十七条、第三十三条",
    materials:
      "可提供原文与建议内容的对照；如有相关史料、证据，可一并提交。无法直接查看原文时提供可定位的线索。",
  },
  {
    slug: "anonymize",
    type: "privacy",
    group: 1,
    title: "申请匿名化处理",
    lead: "申请处理可直接或间接识别本人身份的记载；匿名后仍可识别的，应继续采取必要保护措施。",
    basis: "第十三条、第十五条、第十六条（四）",
    materials:
      "可选本人已核验的人物档案或相关史事，或提供页面线索。仅列出需要保护的信息及必要关联，不提交无关证件。",
  },
  {
    slug: "restrict",
    type: "privacy",
    group: 1,
    title: "申请限制公开范围",
    lead: "申请限制有关史事或个人信息的公开范围，说明希望采取的保护措施及需要紧急处理的风险。",
    basis: "第十五条、第十六条（四）、第十八条",
    materials:
      "提供相关史事或页面、希望限制的范围，以及必要的风险说明。当前公开情况只展示有权读取的信息。",
  },
  {
    slug: "delete",
    type: "record_deletion",
    group: 1,
    title: "申请删除史事",
    lead: "要求删除不适宜继续保存或公开的内容。正式入史内容依规定程序办理。",
    basis: "第十六条（五）、第十七条、第十八条、第三十三条",
    materials:
      "请定位整篇史事、特定段落或特定个人信息。说明理由与证据为选填，不构成申请前提。",
  },
  {
    slug: "withdraw-consent",
    type: "other_rights",
    group: 1,
    title: "监护人撤销同意",
    lead: "核验既有监护同意凭证后撤销本人作出的同意；无法提供凭证时，可请求委员会协助核验。",
    basis: "第十四条、第十六条（七）",
    materials:
      "保留原确认凭证、事项标识及承诺码即可直接核验；没有凭证时仅提交必要的人工核查线索，不上传无关身份材料。",
  },
  {
    slug: "review",
    type: "appeal",
    group: 2,
    title: "申请复核处理结果",
    lead: "对已办理权利事项的处理决定提出异议并申请复核。",
    basis: "第十六条（六）、第十七条、第十八条",
    materials:
      "选择本人已有工单，或提供原办理事项线索；持有原工单安全凭证的访客可核验关联。",
  },
  {
    slug: "other",
    type: "other_rights",
    group: 2,
    title: "其他权利保障事项",
    lead: "提出依法享有而不属于以上事务的权利请求，包括本人撤回对记载、传播或处理的同意。",
    basis: "第十六条（七）、第十七条、第十八条",
    materials: "请提供必要事项线索，无需提交与请求无关的个人信息。",
  },
  {
    slug: "privacy",
    type: "privacy",
    group: 1,
    title: "其他隐私保护措施",
    lead: "申请匿名化、限制公开范围之外适当的隐私保护措施。",
    basis: "第十三条、第十五条、第十六条（四）",
    materials:
      "仅提供必要信息。也可通过独立匿名化和限制公开范围页面办理具体措施。",
  },
] as const satisfies readonly {
  slug: string;
  type: IssueType;
  group: number;
  title: string;
  lead: string;
  basis: string;
  materials: string;
}[];

export type Service = (typeof services)[number];
export type ServiceSlug = Service["slug"];
export function serviceForSlug(slug: string) {
  return services.find((service) => service.slug === slug);
}
export function serviceForType(type: IssueType | "") {
  return services.find(
    (service) =>
      service.type === type &&
      (type === "privacy"
        ? service.slug === "privacy"
        : type === "other_rights"
          ? service.slug === "other"
          : true),
  );
}
export function serviceHref(slug: ServiceSlug, record?: number) {
  return `/rights/ticket/${slug}${record ? "?record=" + record : ""}`;
}
export const typedForm = (slug: ServiceSlug | undefined) =>
  slug && slug !== "other" && slug !== "privacy" ? slug : undefined;
