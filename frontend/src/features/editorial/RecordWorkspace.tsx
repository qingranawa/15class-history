import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { TablePageSkeleton } from "@/components/ui/page-skeletons";
import { recordManagementLevel } from "@/session/committee-roles";
import { queryData, roleAtLeast, useEditor, useEditorQuery } from "./lifecycle";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { EditorialManagementCard } from "./EditorialManagementCard";
import { RecordEditorSkeleton } from "./RecordEditorSkeleton";
import {
  canEditRecord,
  RecordSelection,
  recordsSchema,
  versionsSchema,
  statuses,
  typeNames,
  type Mode,
  type RecordRow,
} from "./record-workspace-common";
const RecordDetails = lazy(() =>
  import("./RecordDetails").then((m) => ({ default: m.RecordDetails })),
);
const RecordComposer = lazy(() => import("./RecordComposerForm"));
const RecordRelationDialog = lazy(() =>
  import("./RecordRelationDialog").then((m) => ({
    default: m.RecordRelationDialog,
  })),
);
/** One permission-checked version query through either read or explicit edit mode. */
function SelectedRecord({
  row,
  mode,
  refresh,
  panelId,
  focusHeading,
  close,
  startEditing,
  onEditOriginal,
  onSaved,
}: {
  row: RecordRow;
  mode: Mode;
  refresh: () => Promise<unknown>;
  panelId: string;
  focusHeading: (node: HTMLHeadingElement | null) => void;
  close: () => void;
  startEditing: boolean;
  onEditOriginal: () => void;
  onSaved: () => void;
}) {
  const { identity } = useEditor();
  const query = useEditorQuery(
    ["record-lifecycle-versions", row.id],
    `/api/records/${row.id}/versions`,
    versionsSchema,
    true,
    0,
  );
  const versionRows = queryData(query);
  const versions = versionRows?.filter(
    (v) =>
      v.record_id === row.id &&
      v.access_level >= row.access_level &&
      v.access_level <= recordManagementLevel(identity),
  );
  const original = versions?.find((v) => v.is_original);
  if (startEditing && mode !== "review")
    return (
      <Dialog
        open
        title="编辑史事"
        presentation="editor"
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        {query.isError ? (
          <ErrorState
            title="阅读版本加载失败"
            onRetry={() => void query.refetch()}
          />
        ) : !versions ? (
          <RecordEditorSkeleton />
        ) : original && canEditRecord(row, identity) ? (
          <Suspense fallback={<RecordEditorSkeleton />}>
            <RecordComposer
              row={row}
              original={original}
              cancel={close}
              finish={async () => {
                await refresh();
                onSaved();
              }}
            />
          </Suspense>
        ) : (
          <p role="status">没有可编辑的原文。</p>
        )}
      </Dialog>
    );
  return (
    <Suspense fallback={<LoadingState label="正在读取史事详情" />}>
      <RecordDetails
        row={row}
        mode={mode}
        refresh={refresh}
        panelId={panelId}
        focusHeading={focusHeading}
        close={close}
        onEditOriginal={onEditOriginal}
        query={query}
        versions={versions}
      />
    </Suspense>
  );
}
const headings: Record<Mode, string> = {
  drafts: "草稿与退回稿件",
  review: "稿件审核",
  published: "已发布史事",
  all: "全部史事",
};

export function RecordWorkspace({
  mode,
  initialCreate = false,
  initialStatus,
  initialRecordId,
}: {
  mode: Mode;
  initialCreate?: boolean;
  initialStatus?: "approved" | undefined;
  initialRecordId?: number | undefined;
}) {
  const { identity, epoch, confirmDiscard, clearDirty } = useEditor();
  const queryClient = useQueryClient();
  const [unavailable, setUnavailable] = useState(false);
  // Each selection has its own lease, even when re-opening the same record.
  const [selection, setSelection] = useState<{
    id: number;
    edit: boolean;
    returnToDetails?: boolean;
  } | null>(
    initialRecordId && initialRecordId > 0
      ? { id: initialRecordId, edit: true }
      : null,
  );
  const current = useRef<typeof selection>(selection);
  const list = useRef<HTMLUListElement>(null);
  const focusOnOpen = useRef(selection !== null && !selection.edit);
  const panelId = useId();
  const activeId = selection?.id;
  const independentEdit = mode !== "review";
  useLayoutEffect(() => {
    current.current = selection;
    return () => {
      current.current = null;
    };
  }, [selection]);
  function select(id: number | null, edit = false, returnToDetails = false) {
    const next = id === null ? null : { id, edit, returnToDetails };
    current.current = next;
    focusOnOpen.current = next !== null && !(independentEdit && edit);
    setSelection(next);
    setUnavailable(false);
  }
  const [creating, setCreating] = useState(initialCreate && mode === "drafts");
  const [choosingRelation, setChoosingRelation] = useState(false);
  const [filter, setFilter] = useState(
    mode === "all" ? (initialStatus ?? "") : "",
  );
  const allowed = roleAtLeast(
    identity.role,
    mode === "all"
      ? "SupervisorGeneral"
      : mode === "drafts"
        ? "DraftWriter"
        : "Reviewer",
  );
  const status =
    mode === "review"
      ? "pending_review"
      : mode === "published"
        ? "approved"
        : filter;
  const query = useEditorQuery(
    ["record-lifecycle", mode, status],
    `/api/records${status ? `?status=${status}` : ""}`,
    recordsSchema,
    allowed,
  );
  const recordRows = queryData(query);
  const rows = recordRows
    ? recordRows.filter(
        (row) =>
          row.access_level <= recordManagementLevel(identity) &&
          (status
            ? row.status === status
            : mode === "all"
              ? ["draft", "rejected", "pending_review", "approved"].includes(
                  row.status,
                )
              : row.status === "draft" || row.status === "rejected") &&
          (mode !== "drafts" ||
            identity.role !== "DraftWriter" ||
            row.author_id === identity.id),
      )
    : undefined;
  const refresh = () => query.refetch({ throwOnError: true });
  if (!allowed) return <p role="status">当前账户不能进入此工作区。</p>;
  // Filtering or retrying replaces a selected record, but leaves the separate new draft mounted.
  const canRefreshList = () => creating || confirmDiscard();
  function isCurrent() {
    return selection !== null && current.current === selection;
  }
  function focusHeading(node: HTMLHeadingElement | null) {
    // Focus only for an explicit open, not on polling, revalidation or Retry.
    if (!node || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "center", behavior: "instant" });
  }
  function closeDetails(verifiedSave = false) {
    if (!verifiedSave && !confirmDiscard()) return;
    if (selection?.edit && selection.returnToDetails) {
      select(selection.id);
      return;
    }
    const trigger = list.current?.querySelector<HTMLButtonElement>(
      independentEdit && selection?.edit
        ? `[data-record-edit-trigger="${activeId}"]`
        : `[data-record-trigger="${activeId}"]`,
    );
    select(null);
    trigger?.focus();
  }
  function retire() {
    if (!isCurrent()) return;
    void queryClient.invalidateQueries({
      queryKey: [
        "editor",
        identity.id,
        epoch,
        "record-lifecycle-versions",
        activeId,
      ],
      refetchType: "none",
    });
    clearDirty();
    select(null);
    setUnavailable(true);
    void query.refetch();
  }
  let items: ReactNode;
  if (query.isError)
    items = (
      <ErrorState
        title="稿件加载失败"
        onRetry={() => {
          if (canRefreshList()) void query.refetch();
        }}
      />
    );
  else if (!rows)
    items = (
      <TablePageSkeleton
        rows={5}
        label="正在读取稿件"
        className="page-skeleton--editorial-records"
      />
    );
  else if (!rows.length) items = <p>暂无稿件。</p>;
  else
    items = (
      <ul ref={list} className="editorial-list">
        {rows.map((row) => (
          <EditorialManagementCard
            key={row.id}
            id={row.id}
            title={row.title}
            expanded={
              row.id === activeId && !(independentEdit && selection?.edit)
            }
            controls={panelId}
            onToggle={() => {
              if (!confirmDiscard()) return;
              setCreating(false);
              select(row.id === activeId ? null : row.id);
            }}
            meta={
              <>
                {row.grade} · {typeNames[row.type]} · {statuses[row.status]} ·
                Lv.{row.access_level}
                {row.author_name ? ` · ${row.author_name}` : ""}
                {row.date ? ` · ${row.date}` : ""}
              </>
            }
            excerpt={row.content ?? null}
            hint={
              mode === "review" && (
                <span
                  className="editorial-management-review-hint"
                  aria-hidden="true"
                >
                  预览审核
                </span>
              )
            }
            actions={
              mode !== "review" &&
              canEditRecord(row, identity) && (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  aria-label={`编辑史事：${row.title}`}
                  data-record-edit-trigger={row.id}
                  onClick={() => {
                    if (!confirmDiscard()) return;
                    setCreating(false);
                    select(row.id, true);
                  }}
                >
                  <Pencil size={16} aria-hidden="true" /> 编辑
                </Button>
              )
            }
          >
            {row.id === activeId && (
              <RecordSelection.Provider value={{ isCurrent, retire }}>
                <SelectedRecord
                  key={row.revision}
                  row={row}
                  mode={mode}
                  refresh={refresh}
                  startEditing={!!selection?.edit}
                  panelId={panelId}
                  focusHeading={focusHeading}
                  close={() => closeDetails()}
                  onEditOriginal={() => {
                    if (confirmDiscard()) select(row.id, true, true);
                  }}
                  onSaved={() => {
                    if (isCurrent()) {
                      if (independentEdit && selection?.edit) {
                        closeDetails(true);
                        return;
                      }
                      const next = { id: row.id, edit: false };
                      current.current = next;
                      setSelection(next);
                    }
                  }}
                />
              </RecordSelection.Provider>
            )}
          </EditorialManagementCard>
        ))}
      </ul>
    );
  return (
    <div className="editorial-panel">
      <h2>{headings[mode]}</h2>
      {mode === "drafts" && (
        <div className="editorial-controls">
          <Button
            variant="unstyled"
            type="button"
            onClick={() => {
              if (confirmDiscard()) {
                setCreating(!creating);
                select(null);
              }
            }}
          >
            {creating ? "取消新建" : "新建稿件"}
          </Button>
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              if (confirmDiscard()) {
                setCreating(false);
                select(null);
                setChoosingRelation(true);
              }
            }}
          >
            编辑史事关联
          </Button>
          <label>
            稿件状态
            <Select
              value={filter}
              onChange={(event) => {
                if (!canRefreshList()) return;
                select(null);
                setFilter(event.currentTarget.value);
              }}
            >
              <option value="">草稿与退回</option>
              <option value="draft">草稿</option>
              <option value="rejected">已驳回</option>
            </Select>
          </label>
        </div>
      )}
      {mode === "all" && (
        <div className="editorial-controls">
          <label>
            稿件状态
            <Select
              value={filter}
              onChange={(event) => {
                if (!confirmDiscard()) return;
                select(null);
                setFilter(event.currentTarget.value);
              }}
            >
              <option value="">全部状态</option>
              <option value="draft">草稿</option>
              <option value="rejected">已驳回</option>
              <option value="pending_review">待审核</option>
              <option value="approved">已发布</option>
            </Select>
          </label>
        </div>
      )}
      {creating && mode === "drafts" && (
        <Suspense fallback={<RecordEditorSkeleton />}>
          <RecordComposer
            cancel={() => setCreating(false)}
            finish={async () => {
              await refresh();
              setCreating(false);
            }}
          />
        </Suspense>
      )}
      {choosingRelation && (
        <Suspense fallback={<LoadingState label="正在加载关联编辑" />}>
          <RecordRelationDialog close={() => setChoosingRelation(false)} />
        </Suspense>
      )}
      {unavailable && (
        <p role="alert">
          记录或阅读版本已不可用，或当前操作未获授权。原表单已清除，请重新选择。
        </p>
      )}
      {items}
    </div>
  );
}
