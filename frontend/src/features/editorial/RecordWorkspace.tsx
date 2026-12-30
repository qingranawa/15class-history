import { Link } from "react-router";
import { SearchToolbar } from "@/components/ui/search-toolbar";
import {
  lazy,
  Suspense,
  useId,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { TablePageSkeleton } from "@/components/ui/page-skeletons";
import { recordManagementLevel } from "@/session/committee-roles";
import { queryData, roleAtLeast, useEditor, useEditorQuery } from "./lifecycle";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectPortalContext } from "@/components/ui/select-portal";
import "./record-original-workbench.css";
import { EditorialManagementCard } from "./EditorialManagementCard";
import { RecordEditorSkeleton } from "./RecordEditorSkeleton";
import {
  canEditRecord,
  RecordSelection,
  recordsSchema,
  versionsSchema,
  recordStatusLabel,
  awaitingPublication,
  typeNames,
  type Mode,
  type RecordRow,
  type Version,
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
/** A single main-area editor; the admin main element owns scrolling. */
function OriginalEditorWorkbench({
  children,
  close,
  focus,
}: {
  children: ReactNode;
  close: () => void;
  focus: (node: HTMLElement | null) => void;
}) {
  const surface = useRef<HTMLElement>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(
    null,
  );
  const attachSurface = useCallback((node: HTMLElement | null) => {
    surface.current = node;
    setPortalContainer(node);
  }, []);
  useLayoutEffect(() => {
    const node = surface.current;
    const layout = node?.closest<HTMLElement>(".admin-layout");
    focus(node);
    const viewport = window.visualViewport;
    if (!layout || !viewport) return;
    const update = () => {
      layout.style.setProperty(
        "--editor-visual-height",
        `${viewport.height}px`,
      );
      layout.style.setProperty(
        "--editor-visual-top",
        `${viewport.offsetTop}px`,
      );
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      layout.style.removeProperty("--editor-visual-height");
      layout.style.removeProperty("--editor-visual-top");
    };
  }, [focus]);
  return (
    <section
      className="record-original-workbench"
      ref={attachSurface}
      tabIndex={-1}
      aria-label="编辑史事"
      onKeyDown={(event) => {
        // Select popups and the isolated relationship reader own their Escape.
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          document.querySelector("dialog[open], [role=listbox]")
        )
          return;
        event.preventDefault();
        close();
      }}
    >
      <SelectPortalContext.Provider value={portalContainer}>
        {children}
      </SelectPortalContext.Provider>
    </section>
  );
}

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
  query,
}: {
  row: RecordRow;
  mode: Mode;
  refresh: () => Promise<unknown>;
  panelId: string;
  focusHeading: (node: HTMLElement | null) => void;
  close: () => void;
  startEditing: boolean;
  onEditOriginal: () => void;
  onSaved: (message?: string) => void;
  query: UseQueryResult<Version[]>;
}) {
  const { identity } = useEditor();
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
      <OriginalEditorWorkbench close={close} focus={focusHeading}>
        {(query.isError ||
          !versions ||
          !original ||
          !canEditRecord(row, identity)) && (
          <Button type="button" variant="outline" onClick={close}>
            退出编辑
          </Button>
        )}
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
              finish={async (message) => {
                await refresh();
                onSaved(message);
              }}
            />
          </Suspense>
        ) : (
          <p role="status">没有可编辑的原文。</p>
        )}
      </OriginalEditorWorkbench>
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
  const focusOnOpen = useRef(selection !== null);
  const restoreFocus = useRef<{ id: number; edit: boolean } | null>(null);
  const panelId = useId();
  const activeId = selection?.id;
  const independentEdit = mode !== "review";
  useLayoutEffect(() => {
    current.current = selection;
    return () => {
      current.current = null;
    };
  }, [selection]);
  useLayoutEffect(() => {
    if (selection !== null || !restoreFocus.current) return;
    const { id, edit } = restoreFocus.current;
    restoreFocus.current = null;
    list.current
      ?.querySelector<HTMLButtonElement>(
        edit
          ? `[data-record-edit-trigger="${id}"]`
          : `[data-record-trigger="${id}"]`,
      )
      ?.focus();
  }, [selection]);
  const [governanceNotice, setGovernanceNotice] = useState("");
  function select(id: number | null, edit = false, returnToDetails = false) {
    if (edit) setGovernanceNotice("");
    const next = id === null ? null : { id, edit, returnToDetails };
    current.current = next;
    focusOnOpen.current = next !== null;
    setSelection(next);
    setUnavailable(false);
  }
  const [creating, setCreating] = useState(initialCreate && mode === "drafts");
  const [keyword, setKeyword] = useState("");
  const [choosingRelation, setChoosingRelation] = useState(false);
  const [filter, setFilter] = useState(
    mode === "all" ? (initialStatus ?? "") : "",
  );
  const focusHeading = useCallback((node: HTMLElement | null) => {
    // Focus only for an explicit open, not on polling, revalidation or Retry.
    if (!node || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    node.focus({ preventScroll: true });
    node.scrollIntoView({
      block: node.classList.contains("record-original-workbench")
        ? "start"
        : "center",
      behavior: "instant",
    });
  }, []);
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
        : filter === "pending_publication"
          ? "pending_review"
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
              : row.status === "draft" ||
                row.status === "rejected" ||
                awaitingPublication(row)) &&
          (filter === "pending_publication"
            ? awaitingPublication(row)
            : filter === "pending_review"
              ? !awaitingPublication(row)
              : true) &&
          (mode !== "drafts" ||
            (awaitingPublication(row)
              ? row.author_id === identity.id
              : identity.role !== "DraftWriter" ||
                row.author_id === identity.id)),
      )
    : undefined;
  const separated =
    !!recordRows?.some(
      (row) => row.publication_separated || awaitingPublication(row),
    ) ||
    filter === "pending_publication" ||
    (mode === "review" && filter === "pending_review");
  const match = keyword.trim().toLocaleLowerCase();
  const displayedRows = rows?.filter(
    (row) =>
      row.id === activeId ||
      !match ||
      [
        String(row.id),
        row.title,
        row.content,
        row.author_name,
        row.grade,
        row.date,
        typeNames[row.type],
        recordStatusLabel(row),
      ].some((value) =>
        String(value ?? "")
          .toLocaleLowerCase()
          .includes(match),
      ),
  );
  const focusedRow = displayedRows?.find((row) => row.id === activeId);
  // Keep one version read lease across the same selection's detail and main
  // editor. Moving between views must not mount a second query observer.
  const editingOriginal = !!(focusedRow && selection?.edit && independentEdit);
  const selectedId = focusedRow?.id ?? 0;
  const selectedVersions = useEditorQuery(
    ["record-lifecycle-versions", selectedId],
    `/api/records/${selectedId}/versions`,
    versionsSchema,
    allowed && selectedId > 0,
    0,
  );
  const refresh = () => query.refetch({ throwOnError: true });
  if (!allowed) return <p role="status">当前账户不能进入此工作区。</p>;
  // Filtering or retrying replaces a selected record, but leaves the separate new draft mounted.
  const canRefreshList = () => creating || confirmDiscard();
  function isCurrent() {
    return selection !== null && current.current === selection;
  }

  function closeDetails(verifiedSave = false) {
    if (!verifiedSave && !confirmDiscard()) return;
    if (selection?.edit && selection.returnToDetails) {
      select(selection.id);
      return;
    }
    if (activeId !== undefined)
      restoreFocus.current = {
        id: activeId,
        edit: independentEdit && !!selection?.edit,
      };
    select(null);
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
  function renderSelected(row: RecordRow) {
    return (
      <RecordSelection.Provider value={{ isCurrent, retire }}>
        <SelectedRecord
          key={row.revision}
          query={selectedVersions}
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
          onSaved={(message) => {
            if (isCurrent()) {
              if (message) setGovernanceNotice(message);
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
    );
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
  else if (!rows.length) items = <EmptyState title="暂无稿件。" />;
  else if (!displayedRows?.length)
    items = (
      <EmptyState
        title="没有匹配稿件。"
        description="可调整搜索词或筛选条件。"
      />
    );
  else if (focusedRow && editingOriginal) items = renderSelected(focusedRow);
  else
    items = (
      <ul ref={list} className="editorial-list">
        {displayedRows
          .filter((row) => !focusedRow || row.id === focusedRow.id)
          .map((row) => (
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
                  {row.grade} · {typeNames[row.type]} · {recordStatusLabel(row)}{" "}
                  · Lv.{row.access_level}
                  {row.author_name ? ` · ${row.author_name}` : ""}
                  {row.date ? ` · ${row.date}` : ""}
                </>
              }
              excerpt={row.content ?? null}
              actions={
                mode === "review" ? (
                  <Button
                    size="sm"
                    type="button"
                    aria-label={`${row.id === activeId ? "收起审核" : "预览审核"}：${row.title}`}
                    aria-expanded={row.id === activeId}
                    aria-controls={row.id === activeId ? panelId : undefined}
                    onClick={() => {
                      if (!confirmDiscard()) return;
                      setCreating(false);
                      select(row.id === activeId ? null : row.id);
                    }}
                  >
                    {row.id === activeId ? "收起审核" : "预览审核"}
                  </Button>
                ) : (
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
                )
              }
            >
              {row.id === activeId && renderSelected(row)}
            </EditorialManagementCard>
          ))}
      </ul>
    );
  return (
    <div className="editorial-panel">
      <header className="admin-workspace-heading">
        <h2>
          {mode === "all" && filter === "approved"
            ? headings.published
            : mode === "review" && separated
              ? "审核与正式收录"
              : headings[mode]}
        </h2>
      </header>
      {governanceNotice && <p role="status">{governanceNotice}</p>}
      {mode === "review" && (
        <Link
          to="/admin?tab=published"
          onClick={(event) => {
            if (!confirmDiscard()) event.preventDefault();
          }}
          className="text-link"
        >
          审定已发布史事的修订申请 →
        </Link>
      )}
      {!editingOriginal && (
        <SearchToolbar
          title="稿件"
          fields={{
            keyword: {
              label: "搜索稿件",
              value: keyword,
              placeholder: "标题、正文、编号、作者、学期……",
            },
            ...(mode === "drafts" ||
            mode === "all" ||
            (mode === "review" && separated)
              ? {
                  status: {
                    label: "稿件状态",
                    value: filter,
                    options:
                      mode === "review"
                        ? [
                            ["", "全部审定及待收录"],
                            ["pending_review", "待审核"],
                            ["pending_publication", "待正式收录"],
                          ]
                        : mode === "drafts"
                          ? [
                              [
                                "",
                                separated ? "草稿、退回及待收录" : "草稿与退回",
                              ],
                              ["draft", "草稿"],
                              ["rejected", "已驳回"],
                              ...(separated
                                ? [
                                    [
                                      "pending_publication",
                                      "待正式收录",
                                    ] as const,
                                  ]
                                : []),
                            ]
                          : [
                              ["", "全部状态"],
                              ["draft", "草稿"],
                              ["rejected", "已驳回"],
                              ["pending_review", "待审核"],
                              ...(separated
                                ? [
                                    [
                                      "pending_publication",
                                      "待正式收录",
                                    ] as const,
                                  ]
                                : []),
                              ["approved", "已发布"],
                            ],
                  },
                }
              : {}),
          }}
          count={displayedRows?.length}
          onApply={(next) => {
            if ("status" in next && next.status !== filter) {
              if (!(mode === "drafts" ? canRefreshList() : confirmDiscard()))
                return false;
              select(null);
              setFilter(String(next.status));
            }
            setKeyword(next.keyword);
          }}
          actions={
            mode === "drafts" ? (
              <>
                <Button
                  variant={creating ? "outline" : "default"}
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
              </>
            ) : null
          }
        />
      )}
      {mode === "drafts" && editingOriginal && (
        <Button
          variant={creating ? "outline" : "default"}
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
