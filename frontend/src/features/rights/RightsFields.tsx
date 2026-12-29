import { Link } from "react-router";
import { FormField, Input, Select, Textarea } from "@/components/ui/controls";
import { reportCategories, type IssueType } from "./rights-model";

type FieldsProps = {
  type: IssueType | "";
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
      <FormField
        label="关联史事编号（选填）"
        hint="从史事详情进入时会自动关联。仅填写已知编号；填写编号不会确认不可访问的史事是否存在。"
      >
        <Input
          value={p.record}
          onChange={(e) => p.setRecord(e.currentTarget.value)}
          inputMode="numeric"
          maxLength={16}
        />
      </FormField>
      <FormField label="史事标题或页面线索（选填）">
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
          <h3>申请委员会详细核查</h3>
          <p>
            请注明需要核查的范围或已有史事线索。自动查询可能遗漏，人工核查也须依宪章保护他人权益。
          </p>
          <RecordLinkage {...p} />
          <TextDetail p={p} field="scope" label="查阅或核查范围（选填）" />
          {desc("补充核查线索（选填）")}
        </>
      );
    case "record_objection":
      return (
        <>
          <h3>提出史事异议</h3>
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
              {["真实性", "准确性", "表达方式", "其他符合宪章的异议"].map(
                (v) => (
                  <option key={v}>{v}</option>
                ),
              )}
            </Select>
          </FormField>
          <TextDetail p={p} field="objection_reason" label="异议理由（选填）" />
          {action("希望采取的处理措施（选填）")}
        </>
      );
    case "record_correction":
      return (
        <>
          <h3>申请事实更正</h3>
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
      return (
        <>
          <h3>申请隐私保护</h3>
          <p>
            仅提供与请求必要相关的信息，不必提交身份证件或其他无关敏感材料。
          </p>
          <FormField label="关联史事编号（选填）">
            <Input
              value={p.record}
              onChange={(e) => p.setRecord(e.currentTarget.value)}
              inputMode="numeric"
              maxLength={16}
            />
          </FormField>
          <TextDetail
            p={p}
            field="related_page"
            label="涉及的史事或页面（选填）"
          />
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
              {["匿名化", "限制公开范围", "其他适当保护措施"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </Select>
          </FormField>
          <TextDetail p={p} field="additional_notes" label="补充说明（选填）" />
        </>
      );
    case "record_deletion":
      return (
        <>
          <h3>申请史事删除</h3>
          <p>
            宪章第33条明确符合条件的删除申请不能仅因档案完整性被拒绝。仅需能够定位申请事项，不要求陈述删除理由或提交证明材料。
          </p>
          <RecordLinkage {...p} />
          <TextDetail
            p={p}
            field="deletion_scope"
            label="涉及的删除范围（选填）"
          />
        </>
      );
    case "other_rights":
      return (
        <>
          <h3>其他权利保障事项</h3>
          <p>
            其他依法享有的权利可在此提出。有已核验的监护同意需撤回时，请使用上方独立撤销入口。
          </p>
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
          <Link to="/rights/guardian">监护人独立确认或撤销同意</Link>
        </>
      );
    default:
      return null;
  }
}

export function ReportFields(p: FieldsProps) {
  if (p.type === "appeal")
    return (
      <>
        <h3>申请复核处理结果</h3>
        <p>
          依据宪章第十六条，对权利异议处理结果可依法提出复核。请关联原工单或提供可识别线索。
        </p>
        <FormField label="关联原工单编号（选填）">
          <Input
            value={p.fields.original_case_id ?? p.appealCase ?? ""}
            onChange={(e) =>
              p.setField("original_case_id", e.currentTarget.value)
            }
            maxLength={128}
          />
        </FormField>
        <TextDetail p={p} field="appeal_reason" label="复核理由（选填）" />
        <Detail
          label="其他线索（选填）"
          value={p.description}
          change={p.setDescription}
          maxLength={4000}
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
      <FormField label="已知史事编号（选填）">
        <Input
          value={p.record}
          onChange={(e) => p.setRecord(e.currentTarget.value)}
          inputMode="numeric"
          maxLength={16}
        />
      </FormField>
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
