import { SearchToolbar } from "@/components/ui/search-toolbar";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { Link } from "react-router";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/controls";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { isHighestCommitteeRole, roleLabel } from "@/session/staff-roles";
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
  caseTypeLabel,
  formKindLabels,
  filterStatuses,
  reportTypes,
  casePath,
  detailSchema,
  fieldLabels,
  labels,
  listSchema,
  ownListSchema,
  recordSchema,
  versionSchema,
  type RightsAction,
  type RightsCase,
  type SubjectOption,
} from "./rights-admin-data";
import { RightsCaseMaterials, casePresentation } from "./RightsCaseMaterials";
import { RightsGuardianAdmin } from "./RightsGuardianAdmin";
import { HandlerSelector, SubjectSelector } from "./RightsPersonSelector";
import "./access-workspace.css";
import "./rights-admin.css";

const categories = [
  ["non_report", "全部权利工单"],
  ["rights", "权利申请"],
  ["complaint", "投诉"],
  ["appeal", "申诉"],
] as const;

function RightsListState<T>({ query }: { query: UseQueryResult<T> }) {
  if (query.error instanceof ApiError) {
    if (query.error.status === 403)
      return (
        <ErrorState
          title="未获事项办理授权"
          description="当前账号尚无制度许可的事项办理权限。应由有权负责人完成正式授权；未展示事项内容。"
        />
      );
    if (query.error.status === 401)
      return (
        <ErrorState
          title="当前会话已失效"
          description="请重新登录管理后台后查看事项列表。"
        />
      );
  }
  return <EditorQueryState query={query} label="事项列表" />;
}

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

function OwnSubmittedCases({ mode }: { mode: "tickets" | "reports" }) {
  const { identity, epoch, read } = useEditor();
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({
    category: mode === "reports" ? "report" : "non_report",
    page: String(page),
    page_size: "10",
    sort: "newest",
  });
  const path = "/api/rights/mine?" + params;
  const query = useQuery({
    queryKey: ["rights-own-admin-summary", identity.id, epoch, path],
    queryFn: ({ signal }) => read(path, ownListSchema, { signal }),
    networkMode: "always",
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const data = query.isSuccess && !query.isError ? query.data : undefined;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  useEffect(() => {
    if (data && page > pages) setPage(pages);
  }, [data, page, pages]);
  return (
    <section
      className="rights-own-submissions"
      aria-label="本人提交的事项（只读）"
    >
      <h2>本人提交 · 只读</h2>
      <p className="rights-muted">
        本人提交的事项须回避办理。此处只显示本人申请进度，不展示内部办理资料。{" "}
        <Link to="/account?tab=tickets">我的工单</Link>
      </p>
      <div className="rights-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          刷新本人进度
        </Button>
      </div>
      {!data ? (
        <EditorQueryState query={query} label="本人事项" />
      ) : (
        <>
          {data.items.length === 0 ? (
            <p className="rights-muted">本账户暂无此类已提交事项。</p>
          ) : (
            <ul className="rights-own-submissions__list">
              {data.items
                .filter(
                  (item) => reportTypes.has(item.type) === (mode === "reports"),
                )
                .map((item) => (
                  <li key={item.case_id}>
                    <div>
                      <strong>{caseTypeLabel(item)}</strong>
                      <p className="rights-id">{item.case_id}</p>
                      <p className="rights-muted">
                        {displayTime(item.created_at)}
                      </p>
                    </div>
                    <div className="rights-actions">
                      <Status data={item} />
                      <Link
                        to={`/account?tab=tickets&ticket=${encodeURIComponent(item.case_id)}`}
                      >
                        查看本人进度
                      </Link>
                    </div>
                  </li>
                ))}
            </ul>
          )}
          {pages > 1 && (
            <div className="rights-pagination">
              <p>
                本人事项：共 {data.total} 项 · 第 {data.page} / {pages} 页
              </p>
              <div className="rights-actions">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 1 || query.isFetching}
                  onClick={() => setPage((n) => n - 1)}
                >
                  本人事项上一页
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page >= pages || query.isFetching}
                  onClick={() => setPage((n) => n + 1)}
                >
                  本人事项下一页
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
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
      {["record_objection", "record_correction"].includes(caseData.type) && (
        <details className="rights-current-record-body">
          <summary>查阅当前获准史事正文</summary>
          {query.data.content != null ? (
            <p className="rights-preserve-lines">{query.data.content}</p>
          ) : (
            <p>当前权限范围内未返回正文，不能据此认定原文已核实。</p>
          )}
        </details>
      )}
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
  const [action, setAction] = useState<RightsAction | "">(
    caseData.allowed_actions.length === 1 &&
      caseData.allowed_actions[0] === "resolve_subject"
      ? "resolve_subject"
      : "",
  );
  const [internalNote, setInternalNote] = useState("");
  const [publicMessage, setPublicMessage] = useState("");
  const [decision, setDecision] = useState<
    "none" | "correction" | "privacy" | "deletion"
  >("none");
  const [assignee, setAssignee] = useState("");
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [subjectReady, setSubjectReady] = useState(false);
  const [requiredSubjects, setRequiredSubjects] = useState<number[]>([]);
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
    if (value === action) return;
    if (formRef.current && !confirmFormDiscard(formRef.current)) return;
    onUnconfirmed(false);
    setAction(value);
    setNotice("");
    setPublicMessage("");
    setInternalNote("");
    setAssignee("");
    setSubjects([]);
    setSubjectReady(false);
    setRequiredSubjects([]);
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
      (!subjectReady || (!multipleSubjects && subjects.length !== 1))
    )
      return setNotice("请从当前已核准的查询范围选择核实账号。");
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
      const ids = [...new Set(subjects.map((person) => person.id))];
      if (
        [
          ...new Set([
            ...(caseData.conflict_user_ids ?? []),
            ...requiredSubjects,
          ]),
        ].some((id) => !ids.includes(id))
      )
        return setNotice("必须核验并保留已登记的回避对象。");
      if (multipleSubjects) {
        if (
          (!ids.length && !noImplication) ||
          (ids.length > 0 && noImplication)
        )
          return setNotice(
            "必须独立核验举报对象；存在关联账号时不可确认为无涉账号。",
          );
        payload.subject_user_ids = ids;
        if (noImplication) payload.no_implicated_user = true;
      } else payload.subject_user_id = ids[0];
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
        setSubjects([]);
        setSubjectReady(false);
        setRequiredSubjects([]);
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
      <p className="rights-muted">
        当前事项：{casePresentation(caseData).heading}
      </p>
      <p>
        仅展示服务端核准的动作。内部记录不会自动成为对申请人的公开反馈。涉及史事变更，须使用现行史事管理入口完成实际处理，再由服务器核验结果。
      </p>
      <fieldset className="rights-operation-options">
        <legend>选择办理动作</legend>
        <div className="rights-actions">
          {[...allowed]
            .sort((a, b) => Number(a === "assign") - Number(b === "assign"))
            .map((item) => (
              <Button
                type="button"
                key={item}
                variant={item === action ? "default" : "outline"}
                aria-pressed={item === action}
                disabled={busy || blocked}
                onClick={() => changeAction(item)}
              >
                {actions[item]}
              </Button>
            ))}
        </div>
      </fieldset>
      {action === "assign" &&
        (assignees.isSuccess ? (
          <HandlerSelector
            items={assignees.data.items}
            value={assignee}
            disabled={busy || blocked}
            change={(value) => {
              markDirty();
              setAssignee(value);
            }}
          />
        ) : assignees.isError ? (
          <p role="alert">未能获取办理人员，不能分派。</p>
        ) : (
          <LoadingState label="正在核验可办理人员" />
        ))}
      {action === "resolve_subject" && (
        <>
          <SubjectSelector
            caseId={caseData.case_id}
            revision={caseData.revision}
            multiple={multipleSubjects}
            value={subjects}
            ready={setSubjectReady}
            required={setRequiredSubjects}
            disabled={busy || blocked}
            noImplication={noImplication}
            change={(value) => {
              markDirty();
              setSubjects(value);
            }}
          />
          {multipleSubjects &&
            subjectReady &&
            requiredSubjects.length === 0 && (
              <label className="rights-check-row">
                <Checkbox
                  checked={noImplication}
                  disabled={busy || blocked || subjects.length > 0}
                  onChange={(event) => {
                    markDirty();
                    setNoImplication(event.currentTarget.checked);
                  }}
                />
                经独立核查确认没有关联账号（不得以身份未知代替无涉）
              </label>
            )}
        </>
      )}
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
      {!!action && action !== "resolve_subject" && (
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
            (action === "assign" && !assignee) ||
            (action === "resolve_subject" &&
              (!subjectReady ||
                (multipleSubjects
                  ? !subjects.length && !noImplication
                  : subjects.length !== 1) ||
                requiredSubjects.some(
                  (id) => !subjects.some((person) => person.id === id),
                )))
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
  const heading = useRef<HTMLHeadingElement>(null);
  const operationRegion = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    heading.current?.closest("main")?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [caseId]);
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
  const screened =
    data?.admin_access === "screen" ||
    (!!data?.subject_resolution_mode &&
      data.allowed_actions.every((action) => action === "resolve_subject"));
  function back() {
    if (busy) return;
    if (actionForm.current && !confirmFormDiscard(actionForm.current)) return;
    if (
      !actionForm.current &&
      unconfirmed &&
      !denied &&
      !window.confirm("办理结果尚未核实，确定离开吗？")
    )
      return;
    onClose();
  }
  return (
    <section
      className="rights-case-workbench"
      aria-labelledby="rights-case-heading"
    >
      <header className="rights-case-header">
        <div className="rights-actions">
          <Button
            type="button"
            variant="outline"
            onClick={back}
            aria-disabled={busy}
          >
            返回事项列表
          </Button>
          {data && !query.isError && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                operationRegion.current?.scrollIntoView({ block: "start" });
                operationRegion.current?.focus({ preventScroll: true });
              }}
            >
              前往办理操作
            </Button>
          )}
        </div>
        <div>
          <p className="rights-muted">
            {mode === "reports" ? "监督举报" : "权利保障工单"} · 独立办理工作区
          </p>
          <h1 id="rights-case-heading" ref={heading} tabIndex={-1}>
            工单详情 <span className="rights-id">{caseId}</span>
          </h1>
          <p>仅按当前会话获准范围展示，办理及回避依据由服务端复核。</p>
          {mode === "tickets" && (
            <p>
              依据编纂宪章第十七条，权利保障申请应于五个工作日内予以受理；受理并非办结。
            </p>
          )}
        </div>
      </header>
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
            <span>{caseTypeLabel(data)}</span>
            <span>提交时间：{displayTime(data.created_at)}</span>
            <span>最近更新：{displayTime(data.updated_at)}</span>
            <span>
              办理人员：
              {screened
                ? "回避核验中"
                : data.assigned_handler
                  ? `${data.assigned_handler.username} · ${roleLabel(data.assigned_handler.role)}`
                  : data.assigned_to === null
                    ? "未分派"
                    : `账号 #${data.assigned_to}`}
            </span>
          </div>
          {data.type === "staff_report" && (
            <p className="rights-notice">
              职员举报须执行利益冲突核验。被举报对象及事项处理权限由服务端核验，不能自行处理针对本人的举报。
            </p>
          )}
          <div className="rights-workbench-columns">
            <div className="rights-workbench-primary">
              {screened ? (
                <section
                  className="rights-detail__section"
                  aria-label="回避筛查范围"
                >
                  <h3>独立回避筛查</h3>
                  <p className="rights-notice">
                    当前只获准核验回避对象。申请人、举报正文、材料、关联史事和内部记录不向本阶段开放。先核实已有标识及真实关联账号，再登记独立核验依据。
                  </p>
                  {Object.entries(data.fields ?? {}).map(([key, value]) => (
                    <dl key={key}>
                      <dt>{fieldLabels[key] ?? key}</dt>
                      <dd>{value}</dd>
                    </dl>
                  ))}
                </section>
              ) : (
                <>
                  <section className="rights-detail__section">
                    <RightsCaseMaterials caseData={data} />
                    <Attachments caseData={data} />
                  </section>
                  <section className="rights-detail__section">
                    <h3>关联史事与执行状态</h3>
                    <RelatedRecord caseData={data} />
                    <p>
                      需实际执行史事变更：
                      {data.execution.required ? "是" : "否"}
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
                              {actions[entry.action as RightsAction] ??
                                entry.action}
                            </strong>{" "}
                            · {displayTime(entry.created_at)} ·{" "}
                            {entry.actor_id
                              ? `账号 #${entry.actor_id}`
                              : "系统"}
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
                </>
              )}
            </div>
            <aside
              ref={operationRegion}
              tabIndex={-1}
              className="rights-workbench-actions"
              aria-label="工单办理操作区"
            >
              <CaseAction
                caseData={data}
                refresh={refresh}
                onBusy={setBusy}
                onUnconfirmed={setUnconfirmed}
                formRef={actionForm}
              />
            </aside>
          </div>
        </div>
      )}
    </section>
  );
}

export function RightsAdminPage({
  mode,
  initialStatus = "",
  openPolicy,
}: {
  mode: "tickets" | "reports";
  initialStatus?: string;
  openPolicy?: (() => void) | undefined;
}) {
  const [category, setCategory] = useState(
    mode === "reports" ? "report" : "non_report",
  );
  const [status, setStatus] = useState(
    Object.hasOwn(filterStatuses, initialStatus) ? initialStatus : "",
  );
  const [sort, setSort] = useState("newest");
  const [typeFilter, setTypeFilter] = useState("");
  const [formKindFilter, setFormKindFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [guardianOpen, setGuardianOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const previousScroll = useRef(0);
  function openCase(id: string, button: HTMLButtonElement) {
    opener.current = button;
    previousScroll.current = button.closest("main")?.scrollTop ?? 0;
    setSelected(id);
  }
  function closeCase() {
    setSelected(null);
    requestAnimationFrame(() => {
      const button = opener.current;
      const main = document.getElementById("admin-main-content");
      main?.scrollTo({ top: previousScroll.current });
      if (button?.isConnected) button.focus({ preventScroll: true });
      else main?.focus({ preventScroll: true });
    });
  }
  const path = caseListPath({
    category,
    status,
    sort,
    search,
    page,
    type: typeFilter,
    formKind: formKindFilter,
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
  const listDenied =
    query.error instanceof ApiError && [401, 403].includes(query.error.status);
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
      <header
        className="rights-admin__heading admin-workspace-heading"
        style={selected || guardianOpen ? { display: "none" } : undefined}
      >
        <div>
          <h1>{mode === "reports" ? "监督举报" : "工单管理"}</h1>
          <p>
            {mode === "reports"
              ? "独立举报受理与回避办理"
              : "权利申请、投诉及申诉统一受理；史事和职员举报请进入监督举报。"}
          </p>
        </div>
        <div className="rights-actions">
          {mode === "tickets" &&
            openPolicy &&
            isHighestCommitteeRole(identity.role) && (
              <Button
                type="button"
                variant="outline"
                aria-haspopup="dialog"
                onClick={openPolicy}
              >
                权利制度配置
              </Button>
            )}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void query.refetch();
            }}
            disabled={query.isFetching}
          >
            {listDenied ? "重新检查授权" : "刷新"}
          </Button>
        </div>
      </header>
      {!selected && !guardianOpen && (
        <nav className="rights-categories" aria-label="事项办理分流">
          <Button asChild variant={mode === "tickets" ? "default" : "outline"}>
            <Link
              to="/admin?tab=tickets"
              aria-current={mode === "tickets" ? "page" : undefined}
            >
              工单管理
            </Link>
          </Button>
          <Button asChild variant={mode === "reports" ? "default" : "outline"}>
            <Link
              to="/admin?tab=reports"
              aria-current={mode === "reports" ? "page" : undefined}
            >
              监督举报
            </Link>
          </Button>
        </nav>
      )}
      {mode === "tickets" && (
        <div style={selected ? { display: "none" } : undefined}>
          <RightsGuardianAdmin onPanelChange={setGuardianOpen} />
        </div>
      )}
      <div
        className="rights-list-workspace"
        style={selected || guardianOpen ? { display: "none" } : undefined}
      >
        <p className="rights-muted">
          以下办理列表及统计仅包含当前账号已获授权且不需回避的事项。
        </p>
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
        <div
          className="rights-categories workspace-quick-filters"
          aria-label="事项分类"
        >
          {(mode === "reports" ? [["report", "全部举报"]] : categories).map(
            ([value, label]) => (
              <Button
                key={value}
                type="button"
                variant={value === category ? "default" : "outline"}
                aria-pressed={value === category}
                disabled={listDenied}
                onClick={() => {
                  setCategory(value);
                  setTypeFilter("");
                  setFormKindFilter("");
                  setPage(1);
                }}
              >
                {label}
              </Button>
            ),
          )}
        </div>
        <SearchToolbar
          title="事项"
          disabled={listDenied}
          fields={{
            search: {
              label: "搜索事项编号",
              value: search,
              placeholder: "QR- 事项编号或前缀",
              maxLength: 100,
            },
            status: {
              label: "办理状态",
              value: status,
              options: [["", "全部状态"], ...Object.entries(filterStatuses)],
            },
            type: {
              label: "工单类型",
              value: typeFilter,
              options: [
                ["", "全部类型"],
                ...Object.entries(labels).filter(
                  ([id]) =>
                    reportTypes.has(id) === (mode === "reports") &&
                    (category === "non_report" ||
                      category === "report" ||
                      (category === "rights"
                        ? id !== "complaint" && id !== "appeal"
                        : id === category)),
                ),
              ],
            },
            ...(mode === "tickets" &&
            (category === "non_report" ||
              category === "rights" ||
              category === "appeal")
              ? {
                  formKind: {
                    label: "专属办理事项",
                    value: formKindFilter,
                    options: [
                      ["", "全部专属事项"],
                      ...Object.entries(formKindLabels).filter(
                        ([id]) =>
                          category === "non_report" ||
                          (category === "appeal"
                            ? id === "review"
                            : id !== "review"),
                      ),
                    ],
                  },
                }
              : {}),
            sort: {
              label: "排序",
              value: sort,
              defaultValue: "newest",
              options: [
                ["newest", "最新提交"],
                ["oldest", "最早提交"],
              ],
            },
          }}
          count={data?.total}
          validate={(next) =>
            next.search.trim() &&
            !/^QR-[a-f0-9]{0,32}$/i.test(next.search.trim())
              ? "仅支持 QR- 开头的事项编号或其前缀，请勿填写个人资料。"
              : undefined
          }
          onApply={(next) => {
            setSearch(next.search.trim());
            setStatus(next.status);
            setTypeFilter(next.type);
            setFormKindFilter(next.formKind ?? "");
            setSort(next.sort);
            setPage(1);
          }}
        />
        {!data ? (
          <RightsListState query={query} />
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
                        <td>{caseTypeLabel(item)}</td>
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
                            onClick={(event) =>
                              openCase(item.case_id, event.currentTarget)
                            }
                          >
                            办理<span className="sr-only"> {item.case_id}</span>
                          </Button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {!data.items.some(
                (item) => reportTypes.has(item.type) === (mode === "reports"),
              ) && (
                <p className="access-workspace__empty">
                  当前条件下无可办理事项。本人提交的事项请见下方只读进度；该列表不代表未收到其他事项。
                </p>
              )}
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
      </div>
      {!selected && !guardianOpen && <OwnSubmittedCases mode={mode} />}
      {selected && (
        <CaseDetail
          key={selected}
          mode={mode}
          caseId={selected}
          onClose={closeCase}
          reloadList={() => query.refetch()}
        />
      )}
    </section>
  );
}
