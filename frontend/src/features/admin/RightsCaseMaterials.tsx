import {
  fieldLabels,
  caseTypeLabel,
  type RightsCase,
} from "./rights-admin-data";

type MaterialSection = {
  heading: string;
  keys: readonly string[];
};
type CasePresentation = {
  heading: string;
  guidance: string;
  sections: readonly MaterialSection[];
};

const common = (heading: string, ...keys: string[]): MaterialSection => ({
  heading,
  keys,
});

const access: CasePresentation = {
  heading: "本人史事查询与核查",
  guidance:
    "先核实本人或监护人身份及查阅范围，再核对可访问史事。无法自动查全时开展人工核查；不得向申请人披露其他人员受限信息。",
  sections: [
    common(
      "查询及核验范围",
      "scope",
      "identity_verification",
      "subject_identity",
      "query_scope",
      "time_range",
      "known_records",
      "manual_check_reason",
    ),
  ],
};
const objection: CasePresentation = {
  heading: "史事异议审查",
  guidance:
    "围绕具体争议内容、异议理由及证据核查；区分已查证事实与当事人意见，依法依章确定处理方式及反馈理由。",
  sections: [
    common(
      "争议定位",
      "disputed_content",
      "objection_type",
      "disputed_paragraph",
      "record_version",
      "related_page",
    ),
    common(
      "异议依据",
      "objection_reason",
      "factual_basis",
      "evidence",
      "expected_action",
    ),
  ],
};
const correction: CasePresentation = {
  heading: "事实更正审查",
  guidance:
    "核对申请人引用的原记载与当前获准版本，查证事实依据。建议更正文字不等于已批准的完整新正文；正式决定及实际修订须分别登记、核验。",
  sections: [
    common(
      "更正理由及证据",
      "correction_reason",
      "factual_basis",
      "evidence",
      "record_version",
    ),
  ],
};
const anonymize: CasePresentation = {
  heading: "匿名与个人信息保护",
  guidance:
    "核对涉及的史事、人物称谓和关联信息，必要时排查同一人物的关联记载。匿名化可能需要正文、人物关联及检索结果分别处理，不能只以隐藏姓名认定全部完成。",
  sections: [
    common(
      "需要保护的范围",
      "personal_information",
      "related_page",
      "related_persons",
      "affected_name",
      "alias",
      "related_information",
      "related_content",
      "anonymization_scope",
    ),
    common(
      "申请措施",
      "protection_measure",
      "additional_notes",
      "desired_alias",
      "proposed_alias",
      "suggested_alias",
    ),
  ],
};
const restrict: CasePresentation = {
  heading: "限制公开范围",
  guidance:
    "核对当前公开范围、申请限制的具体对象及紧急情况，必要时先按现有权限开展保护措施。办理决定不等于已实际调整访问等级。",
  sections: [
    common(
      "范围与紧急保护",
      "personal_information",
      "related_page",
      "protection_measure",
      "visibility_scope",
      "requested_access_level",
      "urgency",
      "urgent_reason",
      "desired_scope",
      "urgent_risk",
      "additional_notes",
    ),
  ],
};
const deletion: CasePresentation = {
  heading: "删除申请审查",
  guidance:
    "区分整篇、段落及个人信息删除，核查关联内容、修订记录及实际删除权限。不得以档案完整性为由直接拒绝合法申请；无权访问不等于已经删除。",
  sections: [
    common(
      "删除对象与依据",
      "deletion_scope",
      "disputed_content",
      "personal_information",
      "related_page",
      "deletion_reason",
      "deletion_detail",
      "factual_basis",
      "evidence",
    ),
  ],
};
const review: CasePresentation = {
  heading: "原工单结果复核",
  guidance:
    "核对原事项、原决定及本次复核理由。严格沿用服务端权限、回避及原工单可访问范围；新的复核记录不覆盖此前决定和历史。",
  sections: [
    common(
      "原事项与复核依据",
      "original_case_id",
      "appeal_reason",
      "review_reason",
      "decision_objection",
      "original_result",
      "factual_basis",
      "evidence",
    ),
  ],
};
const consent: CasePresentation = {
  heading: "撤回同意办理",
  guidance:
    "核实申请人或真实监护关系、原同意范围及撤回对象。必须按已获准的独立核验与撤销流程实际处理，不得以本工单办结状态代替原同意撤销。",
  sections: [
    common(
      "同意事项与身份核验",
      "consent_reference",
      "consent_subject",
      "withdrawal_scope",
      "additional_notes",
      "original_consent_reference",
      "consent_scope",
      "guardian_relationship",
      "identity_verification",
      "withdrawal_reason",
      "related_page",
    ),
  ],
};
const report: CasePresentation = {
  heading: "独立举报核查",
  guidance:
    "先完成获准回避核验，再按独立授权查阅材料、调查事实并反馈依法可公开的结果。不得使被举报人处理涉及本人的事项。",
  sections: [
    common(
      "被举报事项与事实",
      "report_category",
      "reported_object",
      "alleged_behavior",
      "related_persons",
      "factual_basis",
      "evidence",
    ),
  ],
};
const other: CasePresentation = {
  heading: "其他权利事项核查",
  guidance: "核实事项实际权利范围及制度依据；不得擅自新增办理条件或拒绝理由。",
  sections: [
    common(
      "事项与依据",
      "subject",
      "complaint_object",
      "factual_basis",
      "additional_notes",
    ),
  ],
};

export function casePresentation(data: RightsCase): CasePresentation {
  const explicit = {
    access,
    objection,
    correction,
    anonymize,
    restrict,
    delete: deletion,
    review,
    "withdraw-consent": consent,
  };
  if (data.form_kind) return explicit[data.form_kind];
  // Older entries have no declared subtype; do not infer a new legal
  // classification from free-form allegations. Use only known historic fields.
  const f = data.fields ?? {};
  switch (data.type) {
    case "record_access":
      return access;
    case "record_objection":
      return objection;
    case "record_correction":
      return correction;
    case "privacy":
      return /限制|restrict/i.test(f.protection_measure ?? "")
        ? restrict
        : anonymize;
    case "record_deletion":
      return deletion;
    case "appeal":
      return review;
    case "other_rights":
      return f.subject === "撤回同意" ? consent : other;
    case "record_report":
    case "staff_report":
      return report;
    default:
      return other;
  }
}

const extraLabels: Record<string, string> = {
  suggested_alias: "建议匿名称谓",
  related_content: "关联信息",
  desired_scope: "申请限制范围",
  urgent_risk: "紧急风险及保护需要",
  deletion_detail: "具体删除对象",
  decision_objection: "对原决定的具体异议",
  consent_subject: "原同意涉及的主体",
  withdrawal_scope: "撤回同意的范围",

  identity_verification: "身份核验情况",
  subject_identity: "申请查阅的本人身份",
  query_scope: "查询范围",
  time_range: "时间范围",
  known_records: "已知史事",
  manual_check_reason: "人工核查原因",
  disputed_paragraph: "争议段落",
  record_version: "相关版本",
  evidence: "证据说明",
  expected_action: "期望处理措施",
  affected_name: "涉及称谓",
  alias: "称谓信息",
  related_information: "关联信息",
  anonymization_scope: "匿名化范围",
  desired_alias: "期望匿名称谓",
  proposed_alias: "建议匿名称谓",
  privacy_subtype: "保护事项类型",
  visibility_scope: "申请公开范围",
  requested_access_level: "申请访问等级",
  urgency: "紧急情况",
  urgent_reason: "紧急保护理由",
  deletion_reason: "删除理由",
  original_result: "原处理结果",
  review_reason: "复核理由",
  consent_reference: "同意事项参考",
  original_consent_reference: "原同意事项参考",
  consent_scope: "原同意范围",
  guardian_relationship: "监护关系说明",
  withdrawal_reason: "撤回理由",
};

export function RightsCaseMaterials({ caseData }: { caseData: RightsCase }) {
  const presentation = casePresentation(caseData);
  const fields = caseData.fields ?? {};
  const isCorrection = presentation === correction;
  const handled = new Set(
    presentation.sections.flatMap((section) => section.keys),
  );
  if (isCorrection) {
    handled.add("original_content");
    handled.add("proposed_correction");
  }
  const surplus = Object.keys(fields).filter((key) => !handled.has(key));
  function fieldList(keys: readonly string[]) {
    return keys
      .filter((key) => fields[key] !== undefined && fields[key] !== "")
      .map((key) => (
        <div key={key}>
          <dt>{fieldLabels[key] ?? extraLabels[key] ?? key}</dt>
          <dd>{fields[key]}</dd>
        </div>
      ));
  }
  return (
    <>
      <div className="rights-specialty-heading">
        <p className="rights-muted">办理事项 · {caseTypeLabel(caseData)}</p>
        <h3>{presentation.heading}</h3>
        <p>{presentation.guidance}</p>
      </div>
      {isCorrection && (
        <section
          aria-label="申请人原文与建议对照"
          className="rights-material-group"
        >
          <h4>申请人原文与建议对照</h4>
          <p className="rights-muted">
            以下均为申请人提交的材料，不代表已证实的记载或已批准的修订。
          </p>
          <div className="rights-text-comparison">
            <div>
              <h5>申请人引用原记载</h5>
              <p>{fields.original_content || "未提供原记载文字。"}</p>
            </div>
            <div>
              <h5>申请人建议更正</h5>
              <p>{fields.proposed_correction || "未提供建议更正文字。"}</p>
            </div>
          </div>
        </section>
      )}
      {presentation.sections.map((section) => {
        const visible = fieldList(section.keys);
        return visible.length ? (
          <section key={section.heading} className="rights-material-group">
            <h4>{section.heading}</h4>
            <dl>{visible}</dl>
          </section>
        ) : null;
      })}
      <section className="rights-material-group">
        <h4>申请陈述及处理诉求</h4>
        <dl>
          {caseData.related_matter && (
            <div>
              <dt>关联事项</dt>
              <dd>{caseData.related_matter}</dd>
            </div>
          )}
          {caseData.description && (
            <div>
              <dt>事实说明</dt>
              <dd>{caseData.description}</dd>
            </div>
          )}
          {caseData.requested_action && (
            <div>
              <dt>处理诉求</dt>
              <dd>{caseData.requested_action}</dd>
            </div>
          )}
          {fieldList(surplus)}
          {caseData.contact && (
            <div>
              <dt>联系方式（仅授权访问）</dt>
              <dd>
                {typeof caseData.contact === "string"
                  ? caseData.contact
                  : Object.values(caseData.contact).join(" · ")}
              </dd>
            </div>
          )}
        </dl>
        {!caseData.description &&
          !caseData.related_matter &&
          !caseData.requested_action &&
          !Object.keys(fields).length && (
            <p>未登记申请正文或事实说明，请核对事项类型及已有材料。</p>
          )}
      </section>
    </>
  );
}
