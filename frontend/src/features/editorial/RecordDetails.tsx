import { GovernancePanel } from "./GovernancePanel";
import {
  RevisionPolicyFields,
  isGovernanceLeader,
  revisionRequest,
} from "./GovernanceRevisionFields";
import {
  lazy,
  Suspense,
  useId,
  useRef,
  useState,
  useLayoutEffect,
  type FormEvent,
} from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { recordManagementLevel } from "@/session/committee-roles";
import { roleAtLeast, useEditor } from "./lifecycle";
import type { DirtySnapshot } from "./dirty-forms";
import { Pencil } from "lucide-react";
import {
  Checkbox,
  Input,
  NumberInput,
  Select,
  Textarea,
} from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { RecordText } from "@/features/records/RecordText";
import { RecordBodyPreview } from "./RecordBodyPreview";
import "./record-details.css";
import {
  Levels,
  get,
  statuses,
  useSave,
  canEditRecord,
  awaitingPublication,
  type Mode,
  type RecordRow,
  type Version,
} from "./record-workspace-common";
const PublicationForm = lazy(() => import("./PublicationForm"));
const DeletionReauth = lazy(() => import("./PublicationReauth"));
type EditorTarget = "new-version" | number;
type VersionMutation = (action: () => Promise<void>) => void;
function VersionForm({
  row,
  parent,
  finish,
  busy,
  runVersionMutation,
}: {
  row?: Version;
  parent: RecordRow;
  finish: () => Promise<unknown>;
  busy: boolean;
  runVersionMutation: VersionMutation;
}) {
  const { identity, write, beginFormSave, commitFormSave } = useEditor();
  const [urgentRevision, setUrgentRevision] = useState(false);
  const submitted = useRef<DirtySnapshot | null>(null);
  const confirmed = useRef(false);
  const acknowledgement = useRef<DirtySnapshot | null>(null);
  const save = useSave(async () => {
    const result = await finish();
    if (confirmed.current && submitted.current) {
      const snapshot = submitted.current;
      commitFormSave(snapshot);
      acknowledgement.current = snapshot;
      submitted.current = null;
      confirmed.current = false;
    }
    return result;
  });
  useLayoutEffect(() => {
    // Radix's native form controls return to their enabled presentation only
    // after the parent releases the mutation lock. Acknowledge the same
    // confirmed form snapshot in that state; newer changes remain dirty.
    if (!busy && !save.busy && acknowledgement.current) {
      const snapshot = acknowledgement.current;
      acknowledgement.current = null;
      commitFormSave(snapshot);
    }
  }, [busy, save.busy, commitFormSave]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || save.blocked) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = get(data, "name").trim();
    const sortOrder = Number(get(data, "sortOrder"));
    if (!name || !Number.isSafeInteger(sortOrder)) return;
    runVersionMutation(() => {
      submitted.current = beginFormSave(form);
      confirmed.current = false;
      return save.run(async () => {
        const payload = {
          name,
          sortOrder,
          body: get(data, "body"),
          notes: get(data, "notes"),
          commentary: get(data, "commentary"),
          accessLevel: Number(get(data, "level")),
          status:
            row?.status === "published"
              ? get(data, "status")
              : (row?.status ?? "draft"),
        };
        if (row && row.status !== "draft") {
          const request = revisionRequest(
            data,
            payload,
            isGovernanceLeader(identity.role),
            row.access_level,
          );
          await write(
            `/api/record-versions/${row.id}${request.urgent ? "" : "/governance"}`,
            request.urgent ? "PUT" : "POST",
            request.body,
            row.revision,
          );
        } else
          await write(
            row
              ? `/api/record-versions/${row.id}`
              : `/api/records/${parent.id}/versions`,
            row ? "PUT" : "POST",
            payload,
            row?.revision,
          );
        confirmed.current = true;
      });
    });
  }
  return (
    <form className="editorial-form" onSubmit={submit}>
      <fieldset disabled={save.blocked || busy}>
        <label>
          版本名称
          <Input
            name="name"
            required
            maxLength={100}
            defaultValue={row?.name ?? ""}
          />
        </label>
        <label>
          正文
          <Textarea name="body" defaultValue={row?.body ?? ""} />
        </label>
        <label>
          史评
          <Textarea name="commentary" defaultValue={row?.commentary ?? ""} />
        </label>
        <label>
          注释
          <Textarea name="notes" defaultValue={row?.notes ?? ""} />
        </label>
        <label>
          显示顺序
          <NumberInput
            name="sortOrder"
            required
            defaultValue={row?.sort_order ?? 1}
          />
        </label>
        <Levels
          min={parent.access_level}
          max={recordManagementLevel(identity)}
          value={row?.access_level ?? parent.access_level}
        />
        {row && row.status !== "draft" ? (
          <>
            <RevisionPolicyFields
              leader={isGovernanceLeader(identity.role)}
              onUrgentChange={setUrgentRevision}
            />
            {row.status === "published" && (
              <label>
                拟变更发布状态
                <Select name="status" defaultValue="published">
                  <option value="published">保持发布</option>
                  <option value="withdrawn">申请撤回</option>
                </Select>
              </label>
            )}
          </>
        ) : (
          <p>先保存未发布版本，再申请正式审定。</p>
        )}
        <Button variant="unstyled" type="submit">
          {row && row.status !== "draft"
            ? urgentRevision
              ? "确认先行修订"
              : "提交修订"
            : row
              ? "保存阅读版本"
              : "添加阅读版本"}
        </Button>
      </fieldset>
      {save.note}
    </form>
  );
}

function VersionCard({
  row,
  original,
  parent,
  defaultRevision,
  editable,
  finish,
  edit,
  leaveEditor,
  busy,
  runVersionMutation,
}: {
  row: Version;
  original: Version | undefined;
  parent: RecordRow;
  defaultRevision: number | undefined;
  editable: boolean;
  finish: () => Promise<unknown>;
  edit: () => void;
  leaveEditor: () => boolean;
  busy: boolean;
  runVersionMutation: VersionMutation;
}) {
  const { write, identity } = useEditor();
  const save = useSave(finish);
  const [compare, setCompare] = useState(false);
  const compareId = useId();
  const compareControl = useRef<HTMLButtonElement>(null);
  return (
    <details className="editorial-card">
      <summary>
        {row.name} · {statuses[row.status]} · Lv.{row.access_level}
        {row.is_default ? " · 默认版本" : ""}
      </summary>
      {original && !row.is_original && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          ref={compareControl}
          aria-expanded={compare}
          aria-controls={compare ? compareId : undefined}
          onClick={() => setCompare((open) => !open)}
        >
          对照原文
        </Button>
      )}
      {compare && original && !row.is_original ? (
        <section id={compareId} aria-label="原文与阅读版本对照">
          <div className="editorial-actions">
            <p>仅对照当前已获准读取的版本，不修改史事实质内容。</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCompare(false);
                compareControl.current?.focus();
              }}
            >
              关闭对照
            </Button>
          </div>
          <div className="record-version-comparison">
            {[original, row].map((version) => (
              <article key={version.id} className="record-editor__paper">
                <h5>{version.is_original ? "原文" : version.name}</h5>
                <p>
                  修订 {version.revision} · Lv.{version.access_level}
                </p>
                {version.body ? (
                  <RecordText value={version.body} />
                ) : (
                  <p>暂无正文。</p>
                )}
                {version.commentary && (
                  <>
                    <h6>史评</h6>
                    <RecordText value={version.commentary} />
                  </>
                )}
                {version.notes && (
                  <>
                    <h6>注释</h6>
                    <RecordText value={version.notes} />
                  </>
                )}
              </article>
            ))}
          </div>
        </section>
      ) : (
        <>
          {row.body ? <RecordText value={row.body} /> : <p>暂无正文。</p>}
          {row.commentary && (
            <p className="editorial-prose">{row.commentary}</p>
          )}
          {row.notes && <p className="editorial-prose">{row.notes}</p>}
        </>
      )}
      {!row.is_original && !busy && (
        <GovernancePanel
          base={`/api/record-versions/${row.id}`}
          revision={row.revision}
          current={{
            name: row.name,
            body: row.body,
            notes: row.notes,
            commentary: row.commentary,
            accessLevel: row.access_level,
            status: row.status,
            sortOrder: row.sort_order,
          }}
          canRequestPublish={editable && row.status !== "published"}
          canRequestDelete={editable && row.status !== "draft"}
          canExecute={editable}
          protection={
            editable && row.status !== "draft"
              ? {
                  value: row.access_level,
                  max: recordManagementLevel(identity),
                }
              : undefined
          }
          refresh={finish}
          beforeExecute={leaveEditor}
        />
      )}
      {editable && (
        <div className="editorial-actions">
          {!row.is_original && (
            <Button
              variant="unstyled"
              type="button"
              disabled={busy}
              onClick={edit}
            >
              编辑阅读版本
            </Button>
          )}
          {row.status === "published" &&
            !row.is_default &&
            defaultRevision !== undefined && (
              <Button
                variant="unstyled"
                type="button"
                disabled={save.blocked || busy}
                onClick={() => {
                  if (!leaveEditor()) return;
                  runVersionMutation(() =>
                    save.run(() =>
                      write(
                        `/api/records/${parent.id}/default-version`,
                        "PUT",
                        { versionId: row.id, versionRevision: row.revision },
                        defaultRevision,
                      ),
                    ),
                  );
                }}
              >
                设为默认阅读版本
              </Button>
            )}
          {!row.is_original && row.status === "draft" && (
            <Button
              variant="unstyled"
              type="button"
              disabled={save.blocked || busy}
              onClick={() => {
                if (
                  !busy &&
                  window.confirm(
                    "确认删除这个阅读版本？若它是默认版本，将恢复原文。",
                  ) &&
                  leaveEditor()
                ) {
                  runVersionMutation(() =>
                    save.run(() =>
                      write(
                        `/api/record-versions/${row.id}`,
                        "DELETE",
                        undefined,
                        row.revision,
                      ),
                    ),
                  );
                }
              }}
            >
              删除阅读版本
            </Button>
          )}
          {save.note}
        </div>
      )}
    </details>
  );
}

function ReviewForm({
  row,
  finish,
}: {
  row: RecordRow;
  finish: () => Promise<unknown>;
}) {
  const { write, clearDirty } = useEditor();
  const save = useSave(async () => {
    const result = await finish();
    clearDirty();
    return result;
  });
  const [reasonRequired, setReasonRequired] = useState(false);
  const reasonErrorId = useId();
  function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement)) return;
    const action = submitter.value;
    if (action !== "approve" && action !== "reject") return;
    const data = new FormData(event.currentTarget);
    const comment = get(data, "comment").trim();
    if (action === "reject" && !comment) {
      const input = event.currentTarget.elements.namedItem("comment");
      setReasonRequired(true);
      if (input instanceof HTMLTextAreaElement) input.focus();
      return;
    }
    setReasonRequired(false);
    const separated = row.publication_separated === true;
    if (
      action === "approve" &&
      !window.confirm(
        separated
          ? "确认通过审核并转入待正式收录？此操作不会发布。"
          : "确认通过审核并发布原文？",
      )
    )
      return;
    void save.run(() =>
      write(
        `/api/records/${row.id}/review`,
        "POST",
        {
          action,
          comment,
          ...(separated && action === "approve"
            ? { major_dispute: data.has("majorDispute") }
            : {}),
        },
        row.revision,
      ),
    );
  }
  return (
    <form
      className={
        row.publication_separated === true
          ? "editorial-form editorial-governance"
          : "editorial-form"
      }
      onSubmit={decide}
    >
      <fieldset disabled={save.blocked}>
        <label>
          审核意见
          <Textarea
            name="comment"
            aria-invalid={reasonRequired}
            aria-describedby={reasonRequired ? reasonErrorId : undefined}
            onChange={() => setReasonRequired(false)}
          />
        </label>
        {reasonRequired && (
          <p id={reasonErrorId} role="alert">
            请说明驳回原因。
          </p>
        )}
        {row.publication_separated === true ? (
          <>
            <p>
              审核通过只是审定意见，原文尚不会载入班史；由获正式授权者另行办理收录及发布手续。
            </p>
            <label className="editorial-check">
              <Checkbox name="majorDispute" />
              重大争议需经集体审议
            </label>
          </>
        ) : row.publication_separated === false ? (
          <p>
            独立收录流程当前尚未启用，现行审核通过将直接发布。请核实后操作。
          </p>
        ) : null}
        <div className="editorial-actions">
          <Button type="submit" value="approve">
            {row.publication_separated === true ? "通过审核" : "通过并发布"}
          </Button>
          <Button variant="outline" type="submit" value="reject">
            驳回并退回
          </Button>
        </div>
      </fieldset>
      {save.note}
    </form>
  );
}

export function RecordDetails({
  row,
  mode,
  refresh,
  panelId,
  focusHeading,
  close,
  query,
  versions,
  onEditOriginal,
}: {
  row: RecordRow;
  mode: Mode;
  refresh: () => Promise<unknown>;
  panelId: string;
  focusHeading: (node: HTMLHeadingElement | null) => void;
  close: () => void;
  query: UseQueryResult<Version[]>;
  versions: Version[] | undefined;
  onEditOriginal: () => void;
}) {
  const { identity, write, confirmDiscard } = useEditor();
  const [target, setTarget] = useState<EditorTarget | null>(null);
  const [versionBusy, setVersionBusy] = useState(false);
  const versionMutationLock = useRef(false);
  // Keep pending state at the record panel, not in a revision-keyed form/card:
  // a successful write can display the new version before the parent readback
  // and exact dirty-state acknowledgement have both completed.
  const runVersionMutation: VersionMutation = (action) => {
    if (versionMutationLock.current) return;
    versionMutationLock.current = true;
    setVersionBusy(true);
    void action().finally(() => {
      versionMutationLock.current = false;
      setVersionBusy(false);
    });
  };
  const original = versions?.find((version) => version.is_original);
  const defaultRevision =
    versions?.find((version) => version.is_default)?.default_revision ??
    undefined;
  const mine = row.author_id === identity.id;
  const writer = roleAtLeast(identity.role, "DraftWriter");
  const supervisor = roleAtLeast(identity.role, "SupervisorGeneral");
  const draft = row.status === "draft" || row.status === "rejected";
  const editable = mode !== "review" && canEditRecord(row, identity);
  const versionEditable = editable;
  const finish = async () => {
    await Promise.all([query.refetch({ throwOnError: true }), refresh()]);
  };
  const save = useSave(refresh);
  const versionEditor = useRef<HTMLElement>(null);
  const versionTrigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (target !== null) {
      versionEditor.current?.focus({ preventScroll: true });
      versionEditor.current?.scrollIntoView({
        block: "start",
        behavior: "instant",
      });
    } else if (target === null && versionTrigger.current?.isConnected) {
      versionTrigger.current.focus();
      versionTrigger.current = null;
    }
  }, [target]);
  const versionTarget =
    typeof target === "number"
      ? versions?.find(
          (version) => version.id === target && !version.is_original,
        )
      : undefined;
  function activate(next: EditorTarget | null) {
    if (versionMutationLock.current) return false;
    if (next === target) return true;
    if (!confirmDiscard()) return false;
    if (next !== null && document.activeElement instanceof HTMLElement)
      versionTrigger.current = document.activeElement;
    setTarget(next);
    return true;
  }
  function leaveForMutation() {
    if (versionMutationLock.current || !confirmDiscard()) return false;
    setTarget(null);
    return true;
  }

  return (
    <section
      className="editorial-panel record-reading"
      id={panelId}
      aria-labelledby={`${panelId}-title`}
    >
      <h3 ref={focusHeading} id={`${panelId}-title`} tabIndex={-1}>
        {row.title}
      </h3>
      <div className="editorial-actions">
        <Button
          variant="unstyled"
          type="button"
          disabled={versionBusy}
          onClick={close}
        >
          返回史事列表
        </Button>
        {editable && original && (
          <Button
            variant="outline"
            type="button"
            disabled={versionBusy}
            onClick={onEditOriginal}
          >
            <Pencil size={16} aria-hidden="true" />{" "}
            {row.status === "approved" ? "申请修订原文" : "编辑原文"}
          </Button>
        )}
      </div>
      {row.review_comment && (
        <p className="editorial-prose">审核意见：{row.review_comment}</p>
      )}
      {query.isError ? (
        <ErrorState
          title="阅读版本加载失败"
          onRetry={() => {
            if (leaveForMutation()) void query.refetch();
          }}
        />
      ) : !versions ? (
        <LoadingState label="正在读取原文与阅读版本" />
      ) : (
        <>
          {original ? (
            <RecordBodyPreview
              value={original.body ?? ""}
              label="史事原文"
              heading="史事原文"
              reading
            >
              {original.commentary && (
                <p className="editorial-prose">{original.commentary}</p>
              )}
              {original.notes && (
                <p className="editorial-prose">{original.notes}</p>
              )}
            </RecordBodyPreview>
          ) : (
            <p role="status">没有可读取的原文。未开放原文编辑或审核操作。</p>
          )}
          {!target && original && awaitingPublication(row) && (
            <Suspense fallback={<LoadingState label="正在读取正式收录手续" />}>
              <PublicationForm row={row} finish={finish} />
            </Suspense>
          )}
          {!target &&
            original &&
            (mode === "review" || mode === "all") &&
            row.status === "pending_review" &&
            !awaitingPublication(row) &&
            roleAtLeast(identity.role, "Reviewer") &&
            (mine ? (
              <p role="status">本人提交的稿件须由其他获授权的审定人员审核。</p>
            ) : (
              <ReviewForm row={row} finish={refresh} />
            ))}
          <section aria-label="阅读版本" aria-busy={versionBusy}>
            <h4>阅读版本</h4>
            {versions.map((version) => (
              <VersionCard
                key={`${version.id}:${version.revision}`}
                row={version}
                original={original}
                parent={row}
                editable={versionEditable}
                defaultRevision={defaultRevision}
                finish={finish}
                edit={() => {
                  activate(version.id);
                }}
                leaveEditor={leaveForMutation}
                busy={versionBusy}
                runVersionMutation={runVersionMutation}
              />
            ))}
            {original && versionEditable && (
              <Button
                variant="unstyled"
                type="button"
                aria-expanded={target === "new-version"}
                disabled={versionBusy}
                onClick={() => {
                  activate(target === "new-version" ? null : "new-version");
                }}
              >
                新增阅读版本
              </Button>
            )}
          </section>
          {target && (
            <section
              ref={versionEditor}
              tabIndex={-1}
              aria-label="当前编辑表单"
            >
              <Button
                variant="unstyled"
                type="button"
                disabled={versionBusy}
                onClick={() => {
                  activate(null);
                }}
              >
                关闭当前编辑
              </Button>
              {target === "new-version" && original && versionEditable && (
                <VersionForm
                  parent={row}
                  finish={finish}
                  busy={versionBusy}
                  runVersionMutation={runVersionMutation}
                />
              )}
              {versionTarget && versionEditable && (
                <VersionForm
                  key={`${versionTarget.id}:${versionTarget.revision}`}
                  row={versionTarget}
                  parent={row}
                  finish={finish}
                  busy={versionBusy}
                  runVersionMutation={runVersionMutation}
                />
              )}
            </section>
          )}
          {original && mine && writer && draft && (
            <Button
              variant="unstyled"
              type="button"
              disabled={save.blocked || versionBusy}
              onClick={() => {
                if (
                  window.confirm("确认提交此稿件审核？") &&
                  leaveForMutation()
                ) {
                  void save.run(() =>
                    write(
                      `/api/records/${row.id}/submit-review`,
                      "POST",
                      undefined,
                      row.revision,
                    ),
                  );
                }
              }}
            >
              提交审核
            </Button>
          )}
        </>
      )}
      {row.status === "approved" && !target && !versionBusy && (
        <GovernancePanel
          base={`/api/records/${row.id}`}
          revision={row.revision}
          current={{
            title: row.title,
            grade: row.grade,
            type: row.type,
            date: row.date,
            content: original?.body,
            notes: original?.notes,
            honorific: original?.commentary,
            accessLevel: row.access_level,
          }}
          canRequestDelete={supervisor}
          canExecute={supervisor}
          refresh={finish}
          renderDeletionConfirmation={(controls) => (
            <Suspense fallback={<LoadingState label="正在加载身份确认" />}>
              <DeletionReauth purpose="data_delete" {...controls} />
            </Suspense>
          )}
        />
      )}
      {row.status !== "approved" && supervisor && mode !== "review" && (
        <Button
          variant="unstyled"
          type="button"
          disabled={save.blocked || versionBusy}
          onClick={() => {
            if (
              window.confirm("确认删除此史事及其阅读版本？此操作不可撤销。") &&
              leaveForMutation()
            ) {
              void save.run(() =>
                write(
                  `/api/records/${row.id}`,
                  "DELETE",
                  undefined,
                  row.revision,
                ),
              );
            }
          }}
        >
          删除史事
        </Button>
      )}
      {save.note}
    </section>
  );
}
