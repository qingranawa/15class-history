import "./governance.css";
import { useState } from "react";
import { Checkbox, Textarea } from "@/components/ui/controls";
import { EditorialInputError } from "./lifecycle";
import { formValue } from "./SectionForms";

export const isGovernanceLeader = (role: string) =>
  role === "Chairperson" || role === "ExecutiveDeputyChair";

export function RevisionPolicyFields({
  leader,
  onUrgentChange,
}: {
  leader: boolean;
  onUrgentChange?: (urgent: boolean) => void;
}) {
  const [urgent, setUrgent] = useState(false);
  return (
    <section className="editorial-form__section editorial-governance">
      <h3>正式修订程序</h3>
      <p>普通修订须经独立审定；提交申请不会改变已发布原文。</p>
      <label>
        修订理由及依据
        <Textarea name="governanceReason" required maxLength={500} />
      </label>
      {leader && (
        <label className="editorial-check">
          <Checkbox
            name="urgentRevision"
            checked={urgent}
            onChange={(event) => {
              setUrgent(event.currentTarget.checked);
              onUrgentChange?.(event.currentTarget.checked);
            }}
          />{" "}
          先行修订（仅紧急情形）
        </label>
      )}
      {urgent ? (
        <>
          <p role="note">
            先行修订立即改变原文，随后必须提交委员会审议。仅适用于宪章规定的紧急修订。
          </p>
          <label className="editorial-check">
            <Checkbox name="urgentConfirmed" required />{" "}
            本人已确认符合宪章第三十三条的先行修订条件。
          </label>
        </>
      ) : (
        <label className="editorial-check">
          <Checkbox name="majorDispute" /> 属于重大争议，需集体审议
        </label>
      )}
    </section>
  );
}

export function revisionRequest(
  data: FormData,
  changes: object,
  leader: boolean,
  currentAccessLevel?: number,
) {
  const reason = formValue(data, "governanceReason").trim();
  if (!reason) throw new EditorialInputError("请填写修订理由及依据。");
  if (data.has("urgentRevision")) {
    const level = (changes as { accessLevel?: unknown }).accessLevel;
    if (
      typeof level === "number" &&
      currentAccessLevel !== undefined &&
      level < currentAccessLevel
    )
      throw new EditorialInputError(
        "扩大公开范围须经普通独立审定，不适用紧急先行修订。",
      );
    if (!leader || !data.has("urgentConfirmed"))
      throw new EditorialInputError("必须由主任或常务副主任确认先行修订。");
    return {
      urgent: true,
      body: {
        ...changes,
        governance: { mode: "urgent", confirmed: true, reason },
      },
    };
  }
  return {
    urgent: false,
    body: {
      operation: "revise",
      reason,
      major_dispute: data.has("majorDispute"),
      changes,
    },
  };
}
