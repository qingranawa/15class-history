import { Link } from "react-router";
import { FormField, Input, Select, Textarea } from "@/components/ui/controls";
import { reportCategories, type IssueType } from "./rights-model";
import { RightsSelector } from "./RightsSelectors";
import type { ServiceSlug } from "./rights-services";
import { PasswordInput } from "@/components/ui/password-input";

type FieldsProps = {
  type: IssueType | "";
  service?: ServiceSlug | undefined;
  recordAccess?: number | undefined;
  setRecordAccess: (value: number | undefined) => void;
  person: string;
  setPerson: (value: string) => void;
  originalReceipt: string;
  originalDecision?: string | undefined;
  setOriginalReceipt: (value: string) => void;
  fields: Record<string, string>;
  setField: (key: string, value: string) => void;
  record: string;
  setRecord: (value: string) => void;
  related: string;
  setRelated: (value: string) => void;
  description: string;
  setDescription: (value: string) => void;
  action: string;
  setAction: (value: string) => void;
  appealCase?: string | undefined;
};

// Share input primitives, not a universal business form. Each type explicitly
// chooses its own inputs, explanation and relevant processing requirements.
function Detail({
  label,
  value,
  change,
  maxLength = 2000,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  maxLength?: number;
}) {
  return (
    <FormField label={label}>
      <Textarea
        value={value}
        maxLength={maxLength}
        onChange={(e) => change(e.currentTarget.value)}
      />
    </FormField>
  );
}
function RecordLinkage(p: FieldsProps) {
  return (
    <>
      <RightsSelector
        kind="records"
        value={p.record}
        onSelect={(choice) => {
          p.setRecord(choice?.id ?? "");
          p.setRecordAccess(choice?.access);
        }}
      />
      <FormField
        label="史事标题或页面线索（选填）"
        hint="没有已授权的匹配史事时，可写标题、日期、内容或其他定位线索；不要求知道数据库编号。"
      >
        <Input
          value={p.related}
          onChange={(e) => p.setRelated(e.currentTarget.value)}
          maxLength={500}
        />
      </FormField>
    </>
  );
}
function TextDetail({
  p,
  field,
  label,
}: {
  p: FieldsProps;
  field: string;
  label: string;
}) {
  return (
    <Detail
      label={label}
      value={p.fields[field] ?? ""}
      change={(value) => p.setField(field, value)}
    />
  );
}
export function TicketFields(p: FieldsProps) {
  const desc = (label: string) => (
    <Detail
      label={label}
      value={p.description}
      change={p.setDescription}
      maxLength={4000}
    />
  );
  const action = (label: string) => (
    <Detail label={label} value={p.action} change={p.setAction} />
  );
  switch (p.type) {
    case "record_access":
      return (
        <>
          <h3>人工查阅与身份核验</h3>
          <p>
            请注明需要核查的范围或已有史事线索。自动查询可能遗漏，人工核查也须依宪章保护他人权益。
          </p>
          <TextDetail p={p} field="scope" label="查阅或核查范围（选填）" />
          {desc("补充核查线索（选填）")}
        </>
      );
    case "record_objection":
      return (
        <>
          <RecordLinkage {...p} />
          <TextDetail
            p={p}
            field="disputed_content"
            label="异议涉及的具体内容（选填）"
          />
          <FormField label="异议类型（选填）">
            <Select
              value={p.fields.objection_type ?? ""}
              onChange={(e) =>
                p.setField("objection_type", e.currentTarget.value)
              }
            >
              <option value="">请选择异议类型</option>
              {[
                "真实性",
                "准确性",
                "表达方式",
                "权益侵害",
                "其他符合宪章的异议",
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </Select>
          </FormField>
          <TextDetail p={p} field="objection_reason" label="异议理由（选填）" />
          <TextDetail
            p={p}
            field="factual_basis"
            label="相关事实及证据（选填）"
          />
          {action("希望采取的处理措施（选填）")}
        </>
      );
    case "record_correction":
      return (
        <>
          <p>
            请区分原有记载和建议更正后的事实；委员会依实际核查处理，不会直接改写史事。
          </p>
          <RecordLinkage {...p} />
          <TextDetail
            p={p}
            field="original_content"
            label="需要更正的原有记载（选填）"
          />
          <TextDetail
            p={p}
            field="proposed_correction"
            label="建议更正后的内容（选填）"
          />
          <TextDetail
            p={p}
            field="correction_reason"
            label="更正理由（选填）"
          />
          <TextDetail p={p} field="factual_basis" label="事实依据（选填）" />
        </>
      );
    case "privacy":
      if (p.service === "anonymize")
        return (
          <>
            <RecordLinkage {...p} />
            <RightsSelector
              kind="people"
              value={p.person}
              onSelect={(choice) => {
                p.setPerson(choice?.id ?? "");
                p.setField(
                  "related_page",
                  choice ? "人物档案：" + choice.label : "",
                );
              }}
              hint="仅可搜索与本人经核验且有权查阅的关联人物档案。"
            />
            <TextDetail
              p={p}
              field="personal_information"
              label="需要匿名化的信息（选填）"
            />
            {desc("申请理由（选填）")}
            <TextDetail
              p={p}
              field="suggested_alias"
              label="建议采用的称谓（选填）"
            />
            <TextDetail
              p={p}
              field="related_content"
              label="需要处理的关联内容（选填）"
            />
            <p className="rights-muted">
              可说明标题、正文、史称、史评、人物档案与阅读版本中的识别线索，避免仅替换姓名仍暴露身份。
            </p>
          </>
        );
      if (p.service === "restrict")
        return (
          <>
            <RecordLinkage {...p} />
            <p className="rights-inline-note">
              当前公开情况：
              {p.recordAccess === undefined
                ? "尚无授权投影，请提供线索，由委员会核查。"
                : p.recordAccess === 0
                  ? "公开"
                  : "当前账户获准查看的受限记载"}
            </p>
            <FormField label="希望限制的公开范围（选填）">
              <Select
                value={p.fields.desired_scope ?? ""}
                onChange={(e) =>
                  p.setField("desired_scope", e.currentTarget.value)
                }
              >
                <option value="">请选择或在说明中填写</option>
                <option>停止对外公开</option>
                <option>仅向有权查阅的人员开放</option>
                <option>其他适当范围</option>
              </Select>
            </FormField>
            {desc("申请理由（选填）")}
            <FormField label="是否存在需要紧急处理的权益风险（选填）">
              <Select
                value={p.fields.urgent_risk ?? ""}
                onChange={(e) =>
                  p.setField("urgent_risk", e.currentTarget.value)
                }
              >
                <option value="">未说明</option>
                <option>是</option>
                <option>否</option>
              </Select>
            </FormField>
            <TextDetail
              p={p}
              field="additional_notes"
              label="风险及其他说明（选填）"
            />
          </>
        );
      return (
        <>
          <p>
            <Link to="/rights/ticket/anonymize">申请匿名化处理</Link> ·{" "}
            <Link to="/rights/ticket/restrict">申请限制公开范围</Link>
          </p>
          <RecordLinkage {...p} />
          <TextDetail
            p={p}
            field="personal_information"
            label="需保护的个人信息（选填）"
          />
          <FormField label="申请采取的保护措施（选填）">
            <Select
              value={p.fields.protection_measure ?? ""}
              onChange={(e) =>
                p.setField("protection_measure", e.currentTarget.value)
              }
            >
              <option value="">请选择保护措施</option>
              <option>匿名化</option>
              <option>限制公开范围</option>
              <option>其他适当保护措施</option>
            </Select>
          </FormField>
          <TextDetail
            p={p}
            field="related_page"
            label="涉及的史事或页面（选填）"
          />
          <TextDetail p={p} field="additional_notes" label="补充说明（选填）" />
        </>
      );
    case "record_deletion":
      return (
        <>
          <p>
            宪章第33条明确符合条件的删除申请不能仅因档案完整性被拒绝。仅需能够定位申请事项，不要求陈述删除理由或提交证明材料。
          </p>
          <RecordLinkage {...p} />
          <FormField label="删除范围（选填）">
            <Select
              value={p.fields.deletion_scope ?? ""}
              onChange={(e) =>
                p.setField("deletion_scope", e.currentTarget.value)
              }
            >
              <option value="">请选择删除范围</option>
              <option>整篇史事</option>
              <option>特定段落</option>
              <option>特定个人信息</option>
              <option>其他范围</option>
            </Select>
          </FormField>
          <TextDetail
            p={p}
            field="deletion_detail"
            label="涉及的删除范围（选填）"
          />
          {desc("删除理由及相关事实（选填）")}
        </>
      );
    case "other_rights":
      if (p.service === "withdraw-consent")
        return (
          <>
            <h3>申请人工核验撤销同意</h3>
            <TextDetail
              p={p}
              field="consent_subject"
              label="涉及人员及监护关系线索（选填）"
            />
            <TextDetail
              p={p}
              field="consent_reference"
              label="原同意事项（选填）"
            />
            <TextDetail
              p={p}
              field="withdrawal_scope"
              label="拟撤销的同意范围（选填）"
            />
            <TextDetail
              p={p}
              field="additional_notes"
              label="核查说明（选填）"
            />
            <p className="rights-muted">
              本申请仅登记人工核查，不自动撤销同意或删除史事。监护关系证明由具备授权的人员按必要范围另外核验。
            </p>
          </>
        );
      return (
        <>
          <h3>其他权利保障事项</h3>
          <p>其他依法享有的权利可在此提出。</p>
          <FormField label="事项主题（选填）">
            <Select
              value={p.fields.subject ?? ""}
              onChange={(event) =>
                p.setField("subject", event.currentTarget.value)
              }
            >
              <option value="">请选择事项主题</option>
              <option value="撤回同意">撤回对记载、传播或信息处理的同意</option>
              <option value="其他依法享有的权利">其他依法享有的权利</option>
            </Select>
          </FormField>
          {p.fields.subject === "撤回同意" ? (
            <>
              <RecordLinkage {...p} />
              {desc("原同意及希望撤回的范围（选填）")}
              {action("希望采取的处理措施（选填）")}
            </>
          ) : (
            <>
              {desc("具体事项及说明（选填）")}
              {action("希望采取的措施（选填）")}
            </>
          )}
        </>
      );
    case "appeal":
      return <ReportFields {...p} />;
    default:
      return null;
  }
}

export function ReportFields(p: FieldsProps) {
  if (p.type === "appeal")
    return (
      <>
        <p>
          依据宪章第十六条，对权利异议处理结果可依法提出复核。请关联原工单或提供可识别线索。
        </p>
        <RightsSelector
          kind="cases"
          value={p.fields.original_case_id ?? p.appealCase ?? ""}
          onSelect={(choice) => {
            p.setField("original_case_id", choice?.id ?? "");
            p.setOriginalReceipt("");
          }}
        />
        {p.originalDecision &&
          (p.fields.original_case_id ?? p.appealCase) === p.appealCase && (
            <div className="rights-original-decision">
              <strong>原处理决定（原工单已核验）</strong>
              <p>{p.originalDecision}</p>
            </div>
          )}
        <details className="rights-notice-disclosure">
          <summary>使用原工单编号及安全查询凭证核验关联</summary>
          <FormField label="原工单编号（选填）">
            <Input
              value={p.fields.original_case_id ?? p.appealCase ?? ""}
              onChange={(e) => {
                p.setField("original_case_id", e.currentTarget.value);
                p.setOriginalReceipt("");
              }}
              maxLength={35}
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="原工单安全查询凭证（选填）"
            hint="仅用于本次核验，不保存在新工单内。"
          >
            <PasswordInput
              value={p.originalReceipt}
              onChange={(e) => p.setOriginalReceipt(e.currentTarget.value)}
              autoComplete="off"
              maxLength={64}
            />
          </FormField>
        </details>
        <TextDetail
          p={p}
          field="decision_objection"
          label="对原处理决定的异议（选填）"
        />
        <TextDetail p={p} field="appeal_reason" label="复核理由（选填）" />
        <Detail
          label="无法核验原工单时的其他线索（选填）"
          value={p.description}
          change={p.setDescription}
          maxLength={4000}
        />
        <Detail
          label="期望复核结果（选填）"
          value={p.action}
          change={p.setAction}
        />
      </>
    );
  if (p.type === "complaint")
    return (
      <>
        <h3>提出投诉</h3>
        <TextDetail
          p={p}
          field="complaint_object"
          label="投诉对象或事项（选填）"
        />
        <Detail
          label="投诉事实及情况（选填）"
          value={p.description}
          change={p.setDescription}
          maxLength={4000}
        />
        <Detail
          label="希望采取的措施（选填）"
          value={p.action}
          change={p.setAction}
        />
      </>
    );
  return (
    <>
      <h3>监督与举报事实登记</h3>
      <FormField label="举报分类 *">
        <Select
          required
          value={p.fields.report_category ?? ""}
          onChange={(e) => p.setField("report_category", e.currentTarget.value)}
        >
          <option value="">选择举报分类</option>
          {reportCategories.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
      </FormField>
      <TextDetail p={p} field="reported_object" label="被举报事项（选填）" />
      <TextDetail
        p={p}
        field="related_persons"
        label="相关人员或史事（选填）"
      />
      <RecordLinkage {...p} />
      <TextDetail
        p={p}
        field="alleged_behavior"
        label="涉嫌违规的具体事实（选填）"
      />
      <p className="rights-muted">
        只提供核查必要的信息；材料由符合授权及回避条件的办理人员处理，不公开举报人身份。
      </p>
    </>
  );
}
