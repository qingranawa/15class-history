import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import {
  Checkbox,
  Input,
  NumberInput,
  Select,
  Textarea,
} from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { roleLabel } from "@/session/staff-roles";
import {
  EditorQueryState,
  useEditor,
  useEditorQuery,
  writeError,
} from "@/features/editorial/lifecycle";
import {
  actions,
  assigneeSchema,
  attachmentDataSchema,
  caseListPath,
  caseStatusLabel,
  filterStatuses,
  reportTypes,
  casePath,
  detailSchema,
  fieldLabels,
  labels,
  listSchema,
  recordSchema,
  versionSchema,
  type RightsAction,
  type RightsCase,
} from "./rights-admin-data";
import { RightsGuardianAdmin } from "./RightsGuardianAdmin";
import "./access-workspace.css";
import "./rights-admin.css";

const categories = [
  ["non_report", "全部工单"],
  ["rights", "权利申请"],
  ["complaint", "投诉"],
  ["appeal", "申诉"],
] as const;

function displayTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString("zh-CN");
}

function Status({
  data,
}: {
  data: Pick<RightsCase, "status" | "disposition" | "display_status">;
}) {
  return (
    <span className={`rights-status rights-status--${data.status}`}>
      {caseStatusLabel(data)}
    </span>
  );
}

/** No case contents in persistent browser storage; only an authenticated, case-scoped query. */
function useCaseDetail(caseId: string) {
  const { identity, epoch, read } = useEditor();
  return useQuery({
    queryKey: ["rights-case", identity.id, epoch, caseId],
    queryFn: ({ signal }) => read(casePath(caseId), detailSchema, { signal }),
    networkMode: "always",
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
}

function RelatedRecord({ caseData }: { caseData: RightsCase }) {
  const id = caseData.record_id;
  const query = useEditorQuery(
    ["rights-linked-record", caseData.case_id, id],
    `/api/records/${id ?? 0}`,
    recordSchema,
    id !== null,
    0,
  );
  const versions = useEditorQuery(
    ["rights-linked-versions", caseData.case_id, id],
    `/api/records/${id ?? 0}/versions`,
    versionSchema,
    id !== null && query.isSuccess && query.data.id === id,
    0,
  );
  if (id === null) return <p>未关联史事。</p>;
  if (query.isError)
    return (
      <div>
        <p>
          无法读取关联史事，可能已删除或当前会话不具备相应史事访问权限。此状态不代表处理义务已经履行。
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void query.refetch();
          }}
        >
          重新核查史事
        </Button>
      </div>
    );
  if (!query.isSuccess || query.data.id !== id)
    return <LoadingState label="正在读取关联史事" />;
  return (
    <div className="rights-related">
      <p>
        <strong>{query.data.title}</strong> · 史事 #{id} · 当前修订{" "}
        {query.data.revision}
      </p>
      <div className="rights-actions">
        <Button asChild variant="outline" size="sm">
          <Link to={`/records/${id}`} target="_blank" rel="noopener noreferrer">
            查看史事（新标签页）
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link
            to={`/admin?tab=records&editRecord=${id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            进入现有史事管理（新标签页）
          </Link>
        </Button>
      </div>
      {versions.isSuccess && (
        <details>
          <summary>
            修订版本（{versions.data.filter((v) => v.record_id === id).length}）
          </summary>
          <ul>
            {versions.data
              .filter((v) => v.record_id === id)
              .map((v) => (
                <li key={v.id}>
                  {v.name} · 修订 {v.revision} · {v.status}
                </li>
              ))}
          </ul>
        </details>
      )}
      {versions.isError && <p>当前无法读取修订历史。</p>}
    </div>
  );
}

function Attachments({ caseData }: { caseData: RightsCase }) {
  const { read, runPending } = useEditor();
  const [notice, setNotice] = useState("");
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  async function download(attachment: RightsCase["attachments"][number]) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice("");
    try {
      const response = await runPending(() =>
        read(
          casePath(
            caseData.case_id,
            "/attachments/" + encodeURIComponent(String(attachment.id)),
          ),
          attachmentDataSchema,
          { method: "POST", body: "{}" },
        ),
      );
      if (
        response.mime !== attachment.mime ||
        response.data_base64.length > Math.ceil(attachment.size / 3) * 4 + 4
      )
        throw new Error("附件格式或长度不一致");
      const bytes = Uint8Array.from(atob(response.data_base64), (character) =>
        character.charCodeAt(0),
      );
      if (bytes.length !== attachment.size) throw new Error("附件长度不一致");
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "application/octet-stream" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download =
        attachment.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 180) ||
        "attachment";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setNotice("附件请求已完成。");
    } catch {
      setNotice("无法取得附件，当前不会公开或绕过访问授权。");
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  }
  return (
    <>
      <h3>申请材料</h3>
      {caseData.attachments.length === 0 ? (
        <p>无附件。</p>
      ) : (
        <ul className="rights-attachments">
          {caseData.attachments.map((attachment) => (
            <li key={attachment.id}>
              <span>
                {attachment.name} · {attachment.size.toLocaleString()} B
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  void download(attachment);
                }}
              >
                下载
              </Button>
            </li>
          ))}
        </ul>
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  );
}

function CaseAction({
  caseData,
  refresh,
  onBusy,
  onUnconfirmed,
  formRef,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  caseData: RightsCase;
  refresh: () => Promise<RightsCase | undefined>;
  onBusy: (busy: boolean) => void;
  onUnconfirmed: (unconfirmed: boolean) => void;
}) {
  const {
    write,
    read,
    runPending,
    markDirty,
    markManualDirty,
    beginFormSave,
    commitFormSave,
    confirmFormDiscard,
  } = useEditor();
  const [action, setAction] = useState<RightsAction | "">("");
  const [internalNote, setInternalNote] = useState("");
  const [publicMessage, setPublicMessage] = useState("");
  const [decision, setDecision] = useState<
    "none" | "correction" | "privacy" | "deletion"
  >("none");
  const [assignee, setAssignee] = useState("");
  const [subject, setSubject] = useState("");
  const [noImplication, setNoImplication] = useState(false);
  const multipleSubjects = caseData.subject_resolution_mode === "multiple";
  const [decisionReference, setDecisionReference] = useState("");
  const [remedy, setRemedy] = useState("");
  const [expectedContent, setExpectedContent] = useState("");
  const [expectedTitle, setExpectedTitle] = useState("");
  const [expectedAccess, setExpectedAccess] = useState("1");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const busyRef = useRef(false);
  const allowed = caseData.allowed_actions.filter(
    (item) =>
      !(
        item === "close" &&
        caseData.execution.required &&
        !caseData.execution.verified
      ),
  );
  const actionAllowed = !!action && allowed.includes(action);
  const assignees = useEditorQuery(
    ["rights-assignees", caseData.case_id, caseData.revision],
    "/api/rights/admin/assignees?case_id=" +
      encodeURIComponent(caseData.case_id),
    assigneeSchema,
    action === "assign" && actionAllowed,
    0,
  );
  const publicAction = [
    "request_supplement",
    "feedback",
    "reject",
    "reopen",
  ].includes(action);
  function changeAction(value: RightsAction | "") {
    if (formRef.current && !confirmFormDiscard(formRef.current)) return;
    onUnconfirmed(false);
    setAction(value);
    setNotice("");
    setPublicMessage("");
    setInternalNote("");
    setAssignee("");
    setSubject("");
    setNoImplication(false);
    setDecision("none");
    setDecisionReference("");
    setRemedy("");
    setExpectedContent("");
    setExpectedTitle("");
    setExpectedAccess("1");
  }

  async function perform(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !actionAllowed || busyRef.current || blocked) return;
    if (action === "reject" && !remedy.trim())
      return setNotice("请填写适用救济途径。");
    if (["reject", "reopen"].includes(action) && !decisionReference.trim())
      return setNotice("请填写正式决定依据。");
    if (publicAction && !publicMessage.trim())
      return setNotice("请填写拟向申请人公开的内容。");
    if (
      action === "assign" &&
      (!assignees.isSuccess ||
        !assignees.data.items.some((item) => String(item.id) === assignee))
    )
      return setNotice("请从服务端核准的办理人员中选择。");
    if (
      action === "resolve_subject" &&
      !multipleSubjects &&
      (!Number.isSafeInteger(Number(subject)) || Number(subject) <= 0)
    )
      return setNotice("请使用已经核实的举报对象账号编号。");
    if (
      action === "decision" &&
      decision !== "none" &&
      caseData.record_id === null
    )
      return setNotice("缺少已关联的史事，不能登记具体史事执行事项。");
    if (["process", "decision"].includes(action) && !internalNote.trim())
      return setNotice("请填写核查情况或处理决定依据。");

    const payload: Record<string, unknown> = { action };
    if (["reject", "reopen"].includes(action))
      payload.decision_reference = decisionReference.trim();
    if (action === "reject") payload.remedy_guidance = remedy.trim();
    if (action === "assign") payload.assignee_id = Number(assignee);
    if (action === "resolve_subject") {
      if (!decisionReference.trim())
        return setNotice("请填写核验举报对象的依据，不能由被举报人自行确认。");
      if (multipleSubjects) {
        const tokens = subject.trim() ? subject.trim().split(/[\s,，]+/) : [];
        if (
          tokens.some(
            (token) =>
              !/^[1-9][0-9]*$/.test(token) ||
              !Number.isSafeInteger(Number(token)),
          )
        )
          return setNotice("请填写正整数账号编号，多个编号用逗号分隔。");
        const ids = [...new Set(tokens.map(Number))];
        if ((caseData.conflict_user_ids ?? []).some((id) => !ids.includes(id)))
          return setNotice("不得移除已登记的回避编号。");
        if (
          (!ids.length && !noImplication) ||
          (ids.length > 0 && noImplication)
        )
          return setNotice(
            "必须独立核验举报对象；存在关联账号时不可确认为无涉账号。",
          );
        payload.subject_user_ids = ids;
        if (noImplication) payload.no_implicated_user = true;
      } else payload.subject_user_id = Number(subject);
      payload.decision_reference = decisionReference.trim();
    }
    if (action === "decision") {
      if (!decisionReference.trim())
        return setNotice("请填写已核实的正式决定依据。");
      if (decision === "correction" && !expectedContent.trim())
        return setNotice("请填写经正式决定核准的完整新正文。");
      payload.decision_action = decision;
      payload.decision_reference = decisionReference.trim();
      if (decision === "correction") {
        payload.expected_record_content = expectedContent;
        if (expectedTitle.trim())
          payload.expected_record_title = expectedTitle.trim();
      }
      if (decision === "privacy")
        payload.expected_access_level = Number(expectedAccess);
    }
    if (internalNote.trim()) payload.internal_note = internalNote.trim();
    if (publicAction) payload.public_message = publicMessage.trim();
    // Even operations with no editable text need a pending/unknown-result token.
    markManualDirty();
    onUnconfirmed(true);
    const submitted = beginFormSave(event.currentTarget);
    busyRef.current = true;
    setBusy(true);
    onBusy(true);
    setNotice("");
    try {
      await runPending(async () => {
        if (
          (action === "decision" && decision !== "none") ||
          action === "verify_execution"
        ) {
          if (caseData.record_id === null) throw new Error("无法核对关联史事");
          try {
            const actual = await read(
              `/api/records/${caseData.record_id}`,
              recordSchema,
            );
            if (actual.id !== caseData.record_id)
              throw new Error("关联史事不一致");
            payload.record_revision = actual.revision;
          } catch (error) {
            if (!(
              action === "verify_execution" &&
              caseData.execution.action === "deletion" &&
              error instanceof ApiError &&
              error.status === 404
            ))
              throw error;
            // A missing record is not proof of deletion. The backend verifies
            // the actual original record's audited deletion before setting verified.
          }
        }
        await write(
          casePath(caseData.case_id, "/action"),
          "PUT",
          payload,
          caseData.revision,
          true,
        );
        const updated = await refresh();
        if (
          !updated ||
          updated.case_id !== caseData.case_id ||
          updated.revision <= caseData.revision
        )
          throw new Error("办理结果待核对");
        if (action === "verify_execution" && !updated.execution.verified)
          throw new Error("服务器尚未确认史事执行结果");
        if (!commitFormSave(submitted)) {
          setNotice("操作已登记并重新核验；保留此后编辑。");
          return;
        }
        onUnconfirmed(false);
        setAction("");
        setAssignee("");
        setSubject("");
        setNoImplication(false);
        setPublicMessage("");
        setInternalNote("");
        setDecision("none");
        setDecisionReference("");
        setRemedy("");
        setExpectedContent("");
        setExpectedTitle("");
        setExpectedAccess("1");
        setNotice("操作已登记并重新核验。");
      });
    } catch (error) {
      setBlocked(true);
      setNotice(
        error instanceof ApiError
          ? writeError(error)
          : "操作结果待核验，请重新读取事项后决定是否继续。",
      );
    } finally {
      setBusy(false);
      busyRef.current = false;
      onBusy(false);
    }
  }

  if (!allowed.length)
    return (
      <div className="rights-action-form">
        <h3>办理操作</h3>
        <p>当前没有服务端核准的办理操作。权限、回避及执行状态由服务端决定。</p>
        {notice && <p role={blocked ? "alert" : "status"}>{notice}</p>}
      </div>
    );
  return (
    <form
      ref={formRef}
      className="rights-action-form"
      onSubmit={perform}
      aria-busy={busy}
    >
      <h3>办理操作</h3>
      <p>
        仅展示服务端核准的动作。内部记录不会自动成为对申请人的公开反馈。涉及史事变更，须使用现行史事管理入口完成实际处理，再由服务器核验结果。
      </p>
      <label>
        选择办理动作
        <Select
          value={action}
          disabled={busy || blocked}
          aria-label="选择办理动作"
          onChange={(event) =>
            changeAction(event.currentTarget.value as RightsAction | "")
          }
        >
          <option value="">请选择</option>
          {allowed.map((item) => (
            <option key={item} value={item}>
              {actions[item]}
            </option>
          ))}
        </Select>
      </label>
      {action === "assign" && (
        <label>
          办理人员（回避筛选由服务端完成）
          <Select
            required
            value={assignee}
            disabled={busy || blocked || !assignees.isSuccess}
            aria-label="办理人员"
            onChange={(event) => {
              setAssignee(event.currentTarget.value);
              markDirty();
            }}
          >
            <option value="">请选择</option>
            {assignees.isSuccess &&
              assignees.data.items.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.username} · {roleLabel(item.role)}
                </option>
              ))}
          </Select>
          {assignees.isSuccess && !assignees.data.items.length && (
            <span>当前无服务端核准的候选办理人员。</span>
          )}
          {assignees.isError && <span>未能获取办理人员，不能分派。</span>}
        </label>
      )}
      {action === "resolve_subject" &&
        (multipleSubjects ? (
          <>
            <label>
              已独立核实的关联账号编号（多个用逗号分隔）
              <Input
                value={subject}
                disabled={busy || blocked || noImplication}
                maxLength={1000}
                onChange={(event) => {
                  setSubject(event.currentTarget.value);
                  markDirty();
                }}
              />
            </label>
            {!!caseData.conflict_user_ids?.length && (
              <p>
                已登记的回避账号编号：{caseData.conflict_user_ids.join("、")}
                。不得移除。
              </p>
            )}
            {!caseData.conflict_user_ids?.length && (
              <label>
                <Checkbox
                  checked={noImplication}
                  disabled={busy || blocked || !!subject.trim()}
                  onChange={(event) => {
                    setNoImplication(event.currentTarget.checked);
                    markDirty();
                  }}
                />
                经独立核查确认没有关联账号（不得以身份未知代替无涉）
              </label>
            )}
          </>
        ) : (
          <label>
            已核实的被举报账号编号
            <NumberInput
              required
              min={1}
              step={1}
              value={subject}
              disabled={busy || blocked}
              onChange={(event) => {
                setSubject(event.currentTarget.value);
                markDirty();
              }}
            />
          </label>
        ))}
      {action === "resolve_subject" && (
        <label>
          核验举报对象的依据
          <Input
            required
            value={decisionReference}
            maxLength={500}
            disabled={busy || blocked}
            onChange={(event) => {
              setDecisionReference(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
      )}
      {action === "decision" && (
        <label>
          处理决定对应的史事变更
          <Select
            value={decision}
            disabled={busy || blocked}
            aria-label="处理决定对应的史事变更"
            onChange={(event) => {
              setDecision(event.currentTarget.value as typeof decision);
              markDirty();
            }}
          >
            <option value="none">不需要史事变更</option>
            <option value="correction">更正</option>
            <option value="privacy">隐私保护</option>
            <option value="deletion">删除</option>
          </Select>
        </label>
      )}
      {action === "decision" && (
        <>
          <label>
            正式处理决定依据
            <Input
              required
              value={decisionReference}
              maxLength={500}
              disabled={busy || blocked}
              onChange={(event) => {
                setDecisionReference(event.currentTarget.value);
                markDirty();
              }}
            />
          </label>
          {decision === "correction" && (
            <>
              <label>
                经决定核准的新正文（完整内容；匿名化修改正文同样使用此项）
                <Textarea
                  required
                  rows={5}
                  value={expectedContent}
                  disabled={busy || blocked}
                  onChange={(event) => {
                    setExpectedContent(event.currentTarget.value);
                    markDirty();
                  }}
                />
              </label>
              <label>
                经决定核准的新标题（如适用）
                <Input
                  value={expectedTitle}
                  disabled={busy || blocked}
                  onChange={(event) => {
                    setExpectedTitle(event.currentTarget.value);
                    markDirty();
                  }}
                />
              </label>
            </>
          )}
          {decision === "privacy" && (
            <label>
              经决定核准的访问等级
              <Select
                value={expectedAccess}
                disabled={busy || blocked}
                onChange={(event) => {
                  setExpectedAccess(event.currentTarget.value);
                  markDirty();
                }}
              >
                {[1, 2, 3, 4, 5, 6].map((level) => (
                  <option key={level} value={String(level)}>
                    Lv.{level}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <p>
            此处记录已获授权的处理决定及预期变更，不直接改动史事。实际变更须通过现有史事管理入口执行。
          </p>
        </>
      )}
      {["reject", "reopen"].includes(action) && (
        <label>
          正式决定依据
          <Input
            required
            value={decisionReference}
            maxLength={500}
            disabled={busy || blocked}
            onChange={(event) => {
              setDecisionReference(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
      )}
      {action === "reject" && (
        <label>
          适用救济途径
          <Textarea
            required
            rows={3}
            maxLength={2000}
            value={remedy}
            disabled={busy || blocked}
            onChange={(event) => {
              setRemedy(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
      )}
      {!!action && (
        <label>
          内部办理意见（仅授权办理人员可见）
          <Textarea
            rows={3}
            value={internalNote}
            disabled={busy || blocked}
            required={action === "process" || action === "decision"}
            maxLength={4000}
            onChange={(event) => {
              setInternalNote(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
      )}
      {publicAction && (
        <label>
          {action === "reject"
            ? "不予受理具体理由（向申请人公开）"
            : "向申请人公开的反馈（独立填写）"}
          <Textarea
            rows={4}
            value={publicMessage}
            disabled={busy || blocked}
            required
            maxLength={4000}
            onChange={(event) => {
              setPublicMessage(event.currentTarget.value);
              markDirty();
            }}
          />
        </label>
      )}
      {action === "verify_execution" && (
        <p>此操作仅核验实际史事变更，不会把事项状态代替执行证明。</p>
      )}
      {notice && <p role={blocked ? "alert" : "status"}>{notice}</p>}
      <div className="rights-actions">
        {blocked && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              const updated = await refresh();
              if (updated && updated.case_id === caseData.case_id) {
                setBlocked(false);
                setNotice("已重新读取，请核对后选择办理操作。");
              } else setNotice("重新读取失败，仍暂不提交。");
            }}
          >
            重新读取事项
          </Button>
        )}
        <Button
          type="submit"
          disabled={
            !actionAllowed ||
            busy ||
            blocked ||
            (action === "assign" && !assignee)
          }
        >
          {busy ? "正在办理…" : "提交办理操作"}
        </Button>
      </div>
    </form>
  );
}

function CaseDetail({
  caseId,
  onClose,
  reloadList,
  mode,
}: {
  mode: "tickets" | "reports";
  caseId: string;
  onClose: () => void;
  reloadList: () => Promise<unknown>;
}) {
  const { confirmFormDiscard } = useEditor();
  const actionForm = useRef<HTMLFormElement>(null);
  const query = useCaseDetail(caseId);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  // Preserve an unsaved action during transient read-back errors without showing
  // stale private details. Explicit loss of access must immediately remove it.
  const denied =
    query.error instanceof ApiError &&
    [401, 403, 404].includes(query.error.status);
  const data =
    !denied &&
    query.data &&
    query.data.case_id === caseId &&
    reportTypes.has(query.data.type) === (mode === "reports")
      ? query.data
      : undefined;
  async function refresh() {
    const result = await query.refetch();
    await reloadList();
    return result.isSuccess &&
      result.data.case_id === caseId &&
      reportTypes.has(result.data.type) === (mode === "reports")
      ? result.data
      : undefined;
  }
  return (
    <Dialog
      open
      title={`工单详情 · ${caseId}`}
      description="申请内容、内部意见及办理记录仅对授权人员开放"
      onOpenChange={(open) => {
        if (open || busy) return;
        if (actionForm.current && !confirmFormDiscard(actionForm.current))
          return;
        if (
          !actionForm.current &&
          unconfirmed &&
          !denied &&
          !window.confirm("办理结果尚未核实，确定离开吗？")
        )
          return;
        onClose();
      }}
    >
      {query.isError && (
        <ErrorState
          title="无法读取此事项"
          description="未获授权、事项不存在或读取失败。未展示旧详情。"
          onRetry={() => {
            void query.refetch();
          }}
        />
      )}
      {!data ? (
        !query.isError && query.isSuccess ? (
          <ErrorState
            title="无法读取此事项"
            description="未获授权、事项不存在或读取失败。未保留旧详情。"
            onRetry={() => {
              void query.refetch();
            }}
          />
        ) : !query.isError ? (
          <LoadingState label="正在读取事项" />
        ) : null
      ) : (
        <div
          className="rights-detail"
          style={query.isError ? { display: "none" } : undefined}
        >
          <div className="rights-detail__summary">
            <Status data={data} />
            <span>{labels[data.type]}</span>
            <span>{displayTime(data.created_at)}</span>
            <span>
              办理人员：
              {data.assigned_to === null
                ? "未分派"
                : `账号 #${data.assigned_to}`}
            </span>
          </div>
          {data.type === "staff_report" && (
            <p className="rights-notice">
              职员举报须执行利益冲突核验。被举报对象及事项处理权限由服务端核验，不能自行处理针对本人的举报。
            </p>
          )}
          <section className="rights-detail__section">
            <h3>申请内容</h3>
            <dl>
              {data.related_matter && (
                <>
                  <dt>关联事项</dt>
                  <dd>{data.related_matter}</dd>
                </>
              )}
              {data.description && (
                <>
                  <dt>事实说明</dt>
                  <dd>{data.description}</dd>
                </>
              )}
              {data.requested_action && (
                <>
                  <dt>处理诉求</dt>
                  <dd>{data.requested_action}</dd>
                </>
              )}
              {data.fields &&
                Object.entries(data.fields).map(([key, value]) => (
                  <div key={key}>
                    <dt>{fieldLabels[key] ?? key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              {data.contact && (
                <>
                  <dt>联系方式（仅授权访问）</dt>
                  <dd>
                    {typeof data.contact === "string"
                      ? data.contact
                      : Object.values(data.contact).join(" · ")}
                  </dd>
                </>
              )}
            </dl>
            {!data.description &&
              !data.related_matter &&
              !data.requested_action &&
              !Object.keys(data.fields ?? {}).length && (
                <p>
                  此会话没有获准读取申请正文，须先完成相应核验或取得必要权限。
                </p>
              )}
            <Attachments caseData={data} />
          </section>
          <section className="rights-detail__section">
            <h3>关联史事与执行状态</h3>
            <RelatedRecord caseData={data} />
            <p>
              需实际执行史事变更：{data.execution.required ? "是" : "否"}
              ；服务器执行核验：
              {data.execution.verified ? "已核验" : "尚未核验"}。
            </p>
          </section>
          <section className="rights-detail__section">
            <h3>内部办理意见（不向申请人公开）</h3>
            <p className="rights-preserve-lines">
              {data.internal_note || "暂无内部意见。"}
            </p>
          </section>
          <section className="rights-detail__section">
            <h3>已向申请人公开的反馈</h3>
            <p className="rights-preserve-lines">
              {data.feedback || "暂无公开反馈。"}
            </p>
          </section>
          {data.disposition === "not_accepted" && (
            <section className="rights-detail__section">
              <h3>不予受理决定</h3>
              <p className="rights-preserve-lines">
                {data.rejection_reason ||
                  data.feedback ||
                  "请查阅本工单的正式反馈及进度记录。"}
              </p>
              {data.remedy_guidance && (
                <p className="rights-preserve-lines">
                  适用救济途径：{data.remedy_guidance}
                </p>
              )}
            </section>
          )}
          <CaseAction
            caseData={data}
            refresh={refresh}
            onBusy={setBusy}
            onUnconfirmed={setUnconfirmed}
            formRef={actionForm}
          />
          <section className="rights-detail__section">
            <h3>公开进度时间线</h3>
            {data.timeline.length ? (
              <ol>
                {data.timeline.map((entry, index) => (
                  <li key={index}>
                    <strong>{caseStatusLabel(entry)}</strong> ·{" "}
                    {displayTime(entry.created_at)}
                    {entry.message && <p>{entry.message}</p>}
                  </li>
                ))}
              </ol>
            ) : (
              <p>暂无进度记录。</p>
            )}
          </section>
          <section className="rights-detail__section">
            <h3>内部操作记录</h3>
            {data.audit.length ? (
              <ol>
                {data.audit.map((entry, index) => (
                  <li key={index}>
                    <strong>
                      {actions[entry.action as RightsAction] ?? entry.action}
                    </strong>{" "}
                    · {displayTime(entry.created_at)} ·{" "}
                    {entry.actor_id ? `账号 #${entry.actor_id}` : "系统"}
                    {entry.detail && (
                      <p className="rights-preserve-lines">
                        {typeof entry.detail === "string"
                          ? entry.detail
                          : JSON.stringify(entry.detail, null, 2)}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <p>暂无内部操作记录。</p>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}

export function RightsAdminPage({
  mode,
  initialStatus = "",
}: {
  mode: "tickets" | "reports";
  initialStatus?: string;
}) {
  const [category, setCategory] = useState(
    mode === "reports" ? "report" : "non_report",
  );
  const [status, setStatus] = useState(
    Object.hasOwn(filterStatuses, initialStatus) ? initialStatus : "",
  );
  const [sort, setSort] = useState("newest");
  const [typeFilter, setTypeFilter] = useState("");
  const [searchText, setSearchText] = useState("");
  const [searchNotice, setSearchNotice] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const path = caseListPath({
    category,
    status,
    sort,
    search,
    page,
    type: typeFilter,
  });
  const { identity, epoch, read } = useEditor();
  const query = useQuery({
    queryKey: ["rights-case-list", identity.id, epoch, path],
    queryFn: ({ signal }) => read(path, listSchema, { signal }),
    networkMode: "always",
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const data = query.isSuccess ? query.data : undefined;
  const pageCount = data
    ? Math.max(1, Math.ceil(data.total / data.page_size))
    : 1;
  useEffect(() => {
    if (data && page > pageCount) setPage(pageCount);
  }, [data, page, pageCount]);
  useEffect(() => {
    if (
      query.isError &&
      query.error instanceof ApiError &&
      [401, 403, 404].includes(query.error.status)
    )
      setSelected(null);
  }, [query.isError, query.error]);
  const stats =
    data &&
    ([
      ["待受理", data.statistics.pending],
      ["办理中", data.statistics.processing],
      ["待反馈", data.statistics.feedback],
      ["已办结", data.statistics.closed],
      ...(data.statistics.not_accepted === undefined
        ? []
        : ([["不予受理", data.statistics.not_accepted]] as const)),
    ] as const);
  return (
    <section
      className="rights-admin"
      aria-label={mode === "reports" ? "监督举报工作台" : "工单管理工作台"}
    >
      <header className="rights-admin__heading">
        <div>
          <h1>{mode === "reports" ? "监督举报" : "工单管理"}</h1>
          <p>
            {mode === "reports"
              ? "独立举报受理与回避办理"
              : "统一权利保障工单受理"}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            void query.refetch();
          }}
          disabled={query.isFetching}
        >
          刷新
        </Button>
      </header>
      {mode === "tickets" && <RightsGuardianAdmin />}
      {stats && (
        <div className="rights-metrics">
          {stats.map(([name, count]) => (
            <div key={name} className="rights-metric">
              <span>{name}</span>
              <strong>{count.toLocaleString("zh-CN")}</strong>
            </div>
          ))}
        </div>
      )}
      <div className="rights-categories" aria-label="事项分类">
        {(mode === "reports" ? [["report", "全部举报"]] : categories).map(
          ([value, label]) => (
            <Button
              key={value}
              type="button"
              variant={value === category ? "default" : "outline"}
              aria-pressed={value === category}
              onClick={() => {
                setCategory(value);
                setTypeFilter("");
                setPage(1);
              }}
            >
              {label}
            </Button>
          ),
        )}
      </div>
      <form
        className="access-workspace__filters rights-filters"
        onSubmit={(event) => {
          event.preventDefault();
          if (!/^[A-Za-z0-9_-]*$/.test(searchText.trim())) {
            setSearchNotice("仅按事项编号或史事编号搜索，请勿填写个人资料。");
            return;
          }
          setSearchNotice("");
          setSearch(searchText.trim());
          setPage(1);
        }}
      >
        <Input
          aria-label="搜索事项编号或史事编号"
          placeholder="事项编号 / 史事编号"
          value={searchText}
          maxLength={100}
          onChange={(event) => setSearchText(event.currentTarget.value)}
        />
        <Button type="submit" variant="outline">
          搜索
        </Button>
        <Select
          aria-label="办理状态"
          value={status}
          onChange={(event) => {
            setStatus(event.currentTarget.value);
            setPage(1);
          }}
        >
          <option value="">全部状态</option>
          {Object.entries(filterStatuses).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="工单类型"
          value={typeFilter}
          onChange={(event) => {
            setTypeFilter(event.currentTarget.value);
            setPage(1);
          }}
        >
          <option value="">全部类型</option>
          {Object.entries(labels)
            .filter(
              ([id]) =>
                reportTypes.has(id) === (mode === "reports") &&
                (category === "non_report" ||
                  category === "report" ||
                  (category === "rights"
                    ? id !== "complaint" && id !== "appeal"
                    : id === category)),
            )
            .map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
        </Select>
        <Select
          aria-label="排序"
          value={sort}
          onChange={(event) => {
            setSort(event.currentTarget.value);
            setPage(1);
          }}
        >
          <option value="newest">最新提交</option>
          <option value="oldest">最早提交</option>
        </Select>
      </form>
      {searchNotice && <p role="alert">{searchNotice}</p>}
      {!data ? (
        <EditorQueryState query={query} label="事项列表" />
      ) : (
        <>
          <div
            className="access-workspace__scroll rights-table"
            role="region"
            aria-label={
              mode === "reports" ? "监督举报列表" : "权利保障工单列表"
            }
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  {[
                    "事项编号",
                    "事项类型",
                    "关联史事",
                    "提交时间",
                    "状态",
                    "办理人员",
                    "操作",
                  ].map((heading) => (
                    <th key={heading} scope="col">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items
                  .filter(
                    (item) =>
                      reportTypes.has(item.type) === (mode === "reports"),
                  )
                  .map((item) => (
                    <tr key={item.case_id}>
                      <td className="rights-id">{item.case_id}</td>
                      <td>{labels[item.type]}</td>
                      <td>{item.record_id ? `#${item.record_id}` : "—"}</td>
                      <td>{displayTime(item.created_at)}</td>
                      <td>
                        <Status data={item} />
                      </td>
                      <td>
                        {item.assigned_to
                          ? `账号 #${item.assigned_to}`
                          : "未分派"}
                      </td>
                      <td>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setSelected(item.case_id)}
                        >
                          查看<span className="sr-only"> {item.case_id}</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!data.items.some(
              (item) => reportTypes.has(item.type) === (mode === "reports"),
            ) && <p className="access-workspace__empty">当前条件下无事项。</p>}
          </div>
          <div className="rights-pagination">
            <p>
              共 {data.total} 项 · 第 {data.page} / {pageCount} 页
            </p>
            <div className="rights-actions">
              <Button
                type="button"
                variant="outline"
                disabled={page <= 1 || query.isFetching}
                onClick={() => setPage((current) => current - 1)}
              >
                上一页
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={page >= pageCount || query.isFetching}
                onClick={() => setPage((current) => current + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        </>
      )}
      {selected && (
        <CaseDetail
          key={selected}
          mode={mode}
          caseId={selected}
          onClose={() => setSelected(null)}
          reloadList={() => query.refetch()}
        />
      )}
    </section>
  );
}
