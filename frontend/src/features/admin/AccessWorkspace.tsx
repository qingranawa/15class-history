import { Link } from "react-router";
import "./people-mobile-table.css";
import { SearchToolbar } from "@/components/ui/search-toolbar";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { Pencil, RefreshCw } from "lucide-react";
import { LEGACY_GRADES } from "@/app/legacy-routing";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox, Textarea } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { FieldSelect } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  mayAdjustCommitteeAccess,
  committeeAccessLevelOptions,
  isHighestCommitteeRole,
} from "@/session/committee-roles";
import {
  EditorQueryState,
  integerId,
  queryData,
  revision,
  shortText,
  useEditor,
  useEditorQuery,
  writeError,
} from "@/features/editorial/lifecycle";
import "./access-workspace.css";

const userLevels = [0, 1, 2, 3, 4, 5];
const recordLevels = [...userLevels, 6];
const roles: Record<string, string> = {
  user: "普通用户",
  MaterialCollector: "执书委员",
  DraftWriter: "执笔委员",
  Reviewer: "审定委员",
  SupervisorGeneral: "总监制委员",
  DeputySupervisor: "总副监制委员",
  Chairperson: "主任委员",
  ExecutiveDeputyChair: "常务副主任委员",
};
const categories: Record<string, string> = {
  zhengshi: "正史",
  waishi: "外史",
  xishi: "戏史",
};
const statuses: Record<string, string> = {
  draft: "草稿",
  pending_review: "待审核",
  approved: "已发布",
  rejected: "已驳回",
};
const userSchema = z.array(
  z.object({
    id: integerId,
    username: z.string(),
    role: z.string(),
    revision,
    access_level: z.number().int().min(0).max(5),
    roster_exam_no: shortText,
  }),
);
const recordSchema = z.array(
  z.object({
    id: integerId,
    title: z.string(),
    grade: z.string(),
    type: z.string(),
    status: z.string(),
    publication_review: z.unknown().nullish(),
    revision,
    access_level: z.number().int().min(0).max(6),
  }),
);
type User = z.infer<typeof userSchema>[number];
type RecordRow = z.infer<typeof recordSchema>[number];
type Target =
  { kind: "user"; row: User } | { kind: "records"; rows: RecordRow[] };
type Result = {
  id: number;
  title: string;
  error?: string;
  requested?: boolean;
};
const governanceReceipt = z.object({
  id: z.string().uuid(),
  operation: z.literal("revise"),
  status: z.literal("pending"),
  base_revision: revision,
  revision,
});

const levelOptions = (levels: number[]) =>
  levels.map((n) => [String(n), "Lv." + n] as const);
const filterOptions = (values: Record<string, string>, all: string) => [
  ["", all] as const,
  ...Object.entries(values),
];
const levelFilters = (levels: number[]) => [
  ["", "全部等级"] as const,
  ...levelOptions(levels),
];
function reason(error: unknown) {
  if (error instanceof ApiError && error.status < 500 && error.status !== 409)
    return error.message;
  return writeError(error);
}

function isAccessDenied(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function AccessWorkspace() {
  const { identity, write, writeResult, refreshQueries, runPending } =
    useEditor();
  const guard = useEditor();
  const [tab, setTab] = useState("users");
  const usersQuery = useEditorQuery(["access-users"], "/api/users", userSchema);
  const recordsQuery = useEditorQuery(
    ["access-records"],
    "/api/records",
    recordSchema,
  );
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [userLevel, setUserLevel] = useState("");
  const [recordSearch, setRecordSearch] = useState("");
  const [grade, setGrade] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [recordLevel, setRecordLevel] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [bulkLevel, setBulkLevel] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [level, setLevel] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [governanceReason, setGovernanceReason] = useState("");
  const [majorDispute, setMajorDispute] = useState(false);
  const busyRef = useRef(false);
  const users = queryData(usersQuery) ?? [];
  const records = queryData(recordsQuery) ?? [];
  const recordsDenied = isAccessDenied(recordsQuery.error);
  const usersDenied = isAccessDenied(usersQuery.error);
  useEffect(() => {
    // A denied read is not a transient failure: discard local selections and
    // results instead of keeping a path to the previously visible records.
    if (recordsDenied) {
      setSelected([]);
      setBulkLevel("");
    }
    if (recordsDenied || usersDenied) setResults(null);
    if (target && (target.kind === "records" ? recordsDenied : usersDenied)) {
      guard.clearManualDirty();
      setTarget(null);
      setBlocked(false);
      setNotice("当前权限已变化，无法继续核对。");
    }
  }, [recordsDenied, usersDenied, target]);
  const visibleUsers = users.filter(
    (row) =>
      (!userSearch.trim() ||
        row.username
          .toLocaleLowerCase()
          .includes(userSearch.trim().toLocaleLowerCase())) &&
      (!roleFilter || row.role === roleFilter) &&
      (!userLevel || String(row.access_level) === userLevel),
  );
  const visibleRecords = useMemo(() => {
    const search = recordSearch.trim().toLocaleLowerCase();
    return records.filter(
      (row) =>
        (!search ||
          row.title.toLocaleLowerCase().includes(search) ||
          String(row.id) === search ||
          "#" + row.id === search) &&
        (!grade || row.grade === grade) &&
        (!category || row.type === category) &&
        (!status || row.status === status) &&
        (!recordLevel || String(row.access_level) === recordLevel),
    );
  }, [records, recordSearch, grade, category, status, recordLevel]);
  const selectedRows = visibleRecords.filter((row) =>
    selected.includes(row.id),
  );
  const allSelected =
    visibleRecords.length > 0 && selectedRows.length === visibleRecords.length;

  function changeRecordFilter(change: () => void) {
    change();
    setSelected([]);
    setBulkLevel("");
  }
  function openUser(row: User) {
    if (usersQuery.isError || !canChangeUser(row)) return;
    guard.clearManualDirty();
    setBlocked(false);
    setLevel(String(row.access_level));
    setTarget({ kind: "user", row });
    setNotice("");
    setResults(null);
  }
  function openRecords(rows: RecordRow[], next: string) {
    if (recordsQuery.isError) return;
    setGovernanceReason("");
    setMajorDispute(false);
    guard.clearManualDirty();
    setBlocked(false);
    setLevel(next);
    setTarget({ kind: "records", rows });
    if (rows.some((row) => String(row.access_level) !== next))
      guard.markManualDirty();
    setNotice("");
    setResults(null);
  }
  function updateLevel(next: string) {
    setLevel(next);
    if (!target) return;
    const differing =
      target.kind === "user"
        ? String(target.row.access_level) !== next
        : target.rows.some((row) => String(row.access_level) !== next);
    if (differing) guard.markManualDirty();
    else guard.clearManualDirty();
  }
  function closeTarget() {
    if (busyRef.current || !guard.confirmDiscard(true)) return;
    guard.clearManualDirty();
    setBlocked(false);
    setTarget(null);
  }
  function canChangeUser(row: User) {
    return mayAdjustCommitteeAccess(identity, row);
  }
  const wideningPublished =
    target?.kind === "records" &&
    level !== "" &&
    target.rows.some(
      (row) => row.status === "approved" && Number(level) < row.access_level,
    );
  const mixedWidening =
    wideningPublished &&
    target?.kind === "records" &&
    target.rows.some(
      (row) =>
        Number(level) !== row.access_level &&
        !(row.status === "approved" && Number(level) < row.access_level),
    );
  async function submitGovernance() {
    if (
      !target ||
      target.kind !== "records" ||
      !wideningPublished ||
      mixedWidening ||
      blocked ||
      busyRef.current ||
      recordsQuery.isError ||
      !governanceReason.trim()
    )
      return;
    const rows = target.rows.filter(
      (row) => row.status === "approved" && Number(level) < row.access_level,
    );
    if (!rows.length || !recordLevels.includes(Number(level))) return;
    busyRef.current = true;
    setBusy(true);
    const outcome: Result[] = [];
    try {
      await runPending(async () => {
        for (const row of rows) {
          try {
            const receipt = await writeResult(
              `/api/records/${row.id}/governance`,
              "POST",
              {
                operation: "revise",
                changes: { accessLevel: Number(level) },
                reason: governanceReason.trim(),
                major_dispute: majorDispute,
              },
              row.revision,
              true,
              governanceReceipt,
            );
            if (receipt.base_revision !== row.revision)
              throw new Error("申请基准未核对");
            outcome.push({ id: row.id, title: row.title, requested: true });
          } catch (error) {
            outcome.push({
              id: row.id,
              title: row.title,
              error: reason(error),
              requested: true,
            });
          }
        }
        const completed = outcome.filter((item) => !item.error).length;
        setResults(outcome);
        setNotice(
          `已提交 ${completed} 项审议申请；尚未调整访问等级。${completed < outcome.length ? "未确认项请先核对审议队列，不要重复提交。" : "请前往待审核页查看进度。"}`,
        );
        setTarget(null);
        setSelected([]);
        setBulkLevel("");
        guard.clearManualDirty();
        refreshQueries();
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function submit() {
    if (
      !target ||
      wideningPublished ||
      level === "" ||
      blocked ||
      busyRef.current ||
      (target.kind === "user" ? usersQuery.isError : recordsQuery.isError)
    )
      return;
    const value = Number(level);
    if (
      target.kind === "user"
        ? !canChangeUser(target.row) ||
          !committeeAccessLevelOptions(identity.id, target.row).includes(value)
        : !recordLevels.includes(value)
    )
      return;
    busyRef.current = true;
    setBusy(true);
    const outcome: Result[] = [];
    try {
      await runPending(async () => {
        if (target.kind === "user") {
          try {
            await write(
              "/api/users/" + target.row.id + "/access-level",
              "PUT",
              { accessLevel: value },
              target.row.revision,
              true,
            );
            outcome.push({ id: target.row.id, title: target.row.username });
          } catch (error) {
            outcome.push({
              id: target.row.id,
              title: target.row.username,
              error: reason(error),
            });
          }
        } else {
          for (const row of target.rows) {
            try {
              await write(
                "/api/records/" + row.id,
                "PUT",
                { accessLevel: value },
                row.revision,
                true,
              );
              outcome.push({ id: row.id, title: row.title });
            } catch (error) {
              outcome.push({
                id: row.id,
                title: row.title,
                error: reason(error),
              });
            }
          }
        }
        const refreshed = await (target.kind === "user"
          ? usersQuery.refetch()
          : recordsQuery.refetch());
        // A write response is not a verified result. Confirm the live value
        // and relevant revision before acknowledging each independent item.
        if (refreshed.isSuccess) {
          const submittedRows =
            target.kind === "user" ? [target.row] : target.rows;
          for (const item of outcome) {
            if (item.error) continue;
            const original = submittedRows.find((row) => row.id === item.id);
            const actual = refreshed.data.find((row) => row.id === item.id);
            if (
              !original ||
              !actual ||
              actual.access_level !== value ||
              actual.revision < original.revision ||
              (original.access_level !== value &&
                actual.revision <= original.revision)
            )
              item.error = "服务器当前访问等级或修订尚未核对。";
          }
        } else {
          for (const item of outcome)
            if (!item.error) item.error = "写入已返回，重新读取尚未核对。";
        }
        const denied = isAccessDenied(refreshed.error);
        setResults(denied ? null : outcome);
        const failed = outcome.filter((item) => item.error);
        if (denied) {
          guard.clearManualDirty();
          setTarget(null);
          setBlocked(false);
          setNotice("当前权限已变化，无法继续核对。");
        } else if (failed.length) {
          // Keep the proposal and failed item IDs, and demand a fresh
          // authoritative read before a second confirmation or retry.
          guard.markManualDirty();
          setBlocked(true);
          if (target.kind === "records")
            setTarget({
              kind: "records",
              rows: target.rows.filter((row) =>
                failed.some((item) => item.id === row.id),
              ),
            });
          setNotice(
            refreshed.isSuccess
              ? "部分调整未确认，重新读取后再决定。"
              : "重新读取失败，请使用重新读取按钮核对结果。",
          );
        } else {
          guard.clearManualDirty();
          setBlocked(false);
          setSelected([]);
          setBulkLevel("");
          setTarget(null);
          setNotice("已重新读取并核对数据。");
        }
        refreshQueries();
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function reload() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await runPending(async () => {
        const [u, r] = await Promise.all([
          usersQuery.refetch(),
          recordsQuery.refetch(),
        ]);
        const success = u.isSuccess && r.isSuccess;
        setNotice(success ? "已重新读取数据。" : "重新读取失败，请稍后重试。");
        if (!success) return;
        setSelected([]);
        setBulkLevel("");
        if (target) {
          const actual =
            target.kind === "user"
              ? u.data.find((row) => row.id === target.row.id)
              : r.data.filter((row) =>
                  target.rows.some((old) => old.id === row.id),
                );
          if (target.kind === "user") {
            const current = actual as User | undefined;
            if (!current || !canChangeUser(current)) {
              guard.clearManualDirty();
              setTarget(null);
              setBlocked(false);
              setResults(null);
              setNotice("该账号已不可查询，无法确认此前调整结果。");
              return;
            }
            if (String(current.access_level) === level) {
              guard.clearManualDirty();
              setTarget(null);
              setBlocked(false);
              setNotice("重新读取后当前等级已核对。");
            } else {
              setTarget({ kind: "user", row: current });
              setBlocked(false);
              guard.markManualDirty();
            }
          } else {
            const matched = actual as RecordRow[];
            if (matched.length !== target.rows.length) {
              setResults(null);
              setBlocked(true);
              guard.markManualDirty();
              setNotice("部分史事已不可查询，无法确认此前调整结果。");
              return;
            }
            const current = matched.filter(
              (row) => String(row.access_level) !== level,
            );
            if (!current.length) {
              guard.clearManualDirty();
              setTarget(null);
              setBlocked(false);
              setNotice("重新读取后当前等级已核对。");
            } else {
              setTarget({ kind: "records", rows: current });
              setBlocked(false);
              guard.markManualDirty();
            }
          }
        }
      });
    } catch {
      setNotice("重新读取失败，请稍后重试。");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  const targetCount = target?.kind === "records" ? target.rows.length : 1;
  const targetQueryError =
    target?.kind === "user" ? usersQuery.isError : recordsQuery.isError;
  const targetDenied = target?.kind === "user" ? usersDenied : recordsDenied;
  return (
    <section className="editorial-panel access-workspace">
      <header className="access-workspace__heading admin-workspace-heading">
        <div>
          <h2>访问等级</h2>
          <p>管理用户访问权限及史事公开范围。Lv.1 用户须完成班级身份认证。</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void reload();
          }}
        >
          <RefreshCw size={16} aria-hidden="true" /> 重新读取
        </Button>
      </header>
      {notice && <p role="status">{notice}</p>}
      {results?.some((item) => item.requested) && (
        <Link
          className="text-link"
          to="/admin?tab=review"
          onClick={(event) => {
            if (!guard.confirmDiscard()) event.preventDefault();
          }}
        >
          前往待审核页办理审议 →
        </Link>
      )}
      {results && !target && !recordsDenied && !usersDenied && (
        <div className="access-workspace__result" role="status">
          <p>
            成功 {results.filter((r) => !r.error).length} 条，失败{" "}
            {results.filter((r) => r.error).length} 条。
          </p>
          {results.some((r) => r.error) && (
            <ul>
              {results
                .filter((r) => r.error)
                .map((r) => (
                  <li key={r.id}>
                    #{r.id} {r.title} · {r.error}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
      <Tabs value={tab} onValueChange={setTab} ariaLabel="访问等级管理">
        <TabsList>
          <TabsTrigger value="users">用户访问等级</TabsTrigger>
          <TabsTrigger value="records">史事访问等级</TabsTrigger>
        </TabsList>
        <TabsContent value="users">
          <SearchToolbar
            title="用户访问等级"
            fields={{
              search: { label: "搜索用户名", value: userSearch },
              role: {
                label: "筛选角色",
                value: roleFilter,
                options: filterOptions(roles, "全部角色"),
              },
              level: {
                label: "筛选用户等级",
                value: userLevel,
                options: levelFilters(userLevels),
              },
            }}
            count={visibleUsers.length}
            onApply={(next) => {
              setUserSearch(next.search);
              setRoleFilter(next.role);
              setUserLevel(next.level);
            }}
          />
          {usersQuery.isError || !usersQuery.data ? (
            <EditorQueryState query={usersQuery} label="用户等级" />
          ) : (
            <div
              className="access-workspace__scroll people-mobile-table access-users-mobile-table"
              role="region"
              aria-label="用户访问等级表格"
              tabIndex={0}
            >
              <table role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">
                      用户名
                    </th>
                    <th role="columnheader" scope="col">
                      角色
                    </th>
                    <th role="columnheader" scope="col">
                      班级身份
                    </th>
                    <th role="columnheader" scope="col">
                      当前等级
                    </th>
                    <th role="columnheader" scope="col">
                      实际访问权限
                    </th>
                    <th role="columnheader" scope="col">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {visibleUsers.map((row) => (
                    <tr key={row.id} role="row">
                      <td role="cell" data-label="用户名">
                        {row.username}
                      </td>
                      <td role="cell" data-label="角色">
                        {roles[row.role] ?? "未知角色"}
                      </td>
                      <td role="cell" data-label="班级身份">
                        {row.roster_exam_no ? "已认证" : "未认证"}
                      </td>
                      <td role="cell" data-label="当前等级">
                        Lv.{row.access_level}
                      </td>
                      <td role="cell" data-label="实际访问权限">
                        {isHighestCommitteeRole(row.role)
                          ? "全部访问"
                          : "Lv." + row.access_level + " 及以下"}
                      </td>
                      <td
                        role="cell"
                        className="people-mobile-table__operations"
                      >
                        {canChangeUser(row) ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            disabled={busy}
                            onClick={() => openUser(row)}
                          >
                            <Pencil size={14} aria-hidden="true" /> 调整
                          </Button>
                        ) : (
                          <span className="access-workspace__restricted">
                            无调整权限
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visibleUsers.length && (
                <p className="access-workspace__empty">没有匹配的用户。</p>
              )}
            </div>
          )}
        </TabsContent>
        <TabsContent value="records">
          <SearchToolbar
            title="史事访问等级"
            fields={{
              search: { label: "搜索史事标题或编号", value: recordSearch },
              grade: {
                label: "筛选学期",
                value: grade,
                options: [
                  ["", "全部学期"],
                  ...LEGACY_GRADES.map((v) => [v, v] as const),
                ],
              },
              category: {
                label: "筛选栏目",
                value: category,
                options: filterOptions(categories, "全部栏目"),
              },
              status: {
                label: "筛选审核状态",
                value: status,
                options: filterOptions(
                  records.some((row) => row.publication_review)
                    ? { ...statuses, pending_review: "待审核／待正式收录" }
                    : statuses,
                  "全部状态",
                ),
              },
              level: {
                label: "筛选史事等级",
                value: recordLevel,
                options: levelFilters(recordLevels),
              },
            }}
            count={visibleRecords.length}
            onApply={(next) => {
              changeRecordFilter(() => {
                setRecordSearch(next.search);
                setGrade(next.grade);
                setCategory(next.category);
                setStatus(next.status);
                setRecordLevel(next.level);
              });
            }}
          />
          {!!selectedRows.length && (
            <div className="access-workspace__bulk">
              <span>已选择 {selectedRows.length} 篇史事</span>
              <FieldSelect
                label="批量目标访问等级"
                value={bulkLevel}
                onChange={setBulkLevel}
                options={[["", "选择目标等级"], ...levelOptions(recordLevels)]}
                disabled={busy}
              />
              <Button
                type="button"
                size="sm"
                disabled={
                  busy ||
                  recordsQuery.isError ||
                  bulkLevel === "" ||
                  selectedRows.length > 250
                }
                onClick={() => openRecords(selectedRows, bulkLevel)}
              >
                应用调整
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setSelected([])}
              >
                取消选择
              </Button>
              {selectedRows.length > 250 && <span>每次最多调整 250 篇。</span>}
            </div>
          )}
          {recordsQuery.isError || !recordsQuery.data ? (
            <EditorQueryState query={recordsQuery} label="史事等级" />
          ) : (
            <div
              className="access-workspace__scroll people-mobile-table access-records-mobile-table"
              role="region"
              aria-label="史事访问等级表格"
              tabIndex={0}
            >
              <table role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">
                      <Checkbox
                        aria-label="选择当前筛选的全部史事"
                        checked={allSelected}
                        ref={(element) => {
                          if (element)
                            element.indeterminate =
                              selectedRows.length > 0 && !allSelected;
                        }}
                        disabled={busy || !visibleRecords.length}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? visibleRecords.map((r) => r.id)
                              : [],
                          )
                        }
                      />
                    </th>
                    <th role="columnheader" scope="col">
                      编号
                    </th>
                    <th role="columnheader" scope="col">
                      史事标题
                    </th>
                    <th role="columnheader" scope="col">
                      学期
                    </th>
                    <th role="columnheader" scope="col">
                      栏目
                    </th>
                    <th role="columnheader" scope="col">
                      审核状态
                    </th>
                    <th role="columnheader" scope="col">
                      访问等级
                    </th>
                    <th role="columnheader" scope="col">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {visibleRecords.map((row) => (
                    <tr key={row.id} role="row">
                      <td role="cell" data-label="选择史事">
                        <Checkbox
                          aria-label={"选择史事 #" + row.id}
                          checked={selected.includes(row.id)}
                          disabled={busy}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSelected((current) =>
                              checked
                                ? [...current, row.id]
                                : current.filter((id) => id !== row.id),
                            );
                          }}
                        />
                      </td>
                      <td role="cell" data-label="编号">
                        #{row.id}
                      </td>
                      <td role="cell" data-label="史事标题">
                        {row.title}
                      </td>
                      <td role="cell" data-label="学期">
                        {row.grade}
                      </td>
                      <td role="cell" data-label="栏目">
                        {categories[row.type] ?? "未知栏目"}
                      </td>
                      <td role="cell" data-label="审核状态">
                        {row.status === "pending_review" &&
                        row.publication_review
                          ? "待正式收录"
                          : (statuses[row.status] ?? "未知状态")}
                      </td>
                      <td role="cell" data-label="访问等级">
                        Lv.{row.access_level}
                      </td>
                      <td
                        role="cell"
                        className="people-mobile-table__operations"
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            openRecords([row], String(row.access_level))
                          }
                        >
                          <Pencil size={14} aria-hidden="true" /> 调整
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visibleRecords.length && (
                <p className="access-workspace__empty">没有匹配的史事。</p>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
      <Dialog
        open={!!target && !targetDenied && (!targetQueryError || blocked)}
        onOpenChange={(open) => {
          if (!open && !busy) closeTarget();
        }}
        title={
          target?.kind === "user" ? "调整用户访问等级" : "调整史事访问等级"
        }
      >
        {target && !targetDenied && (!targetQueryError || blocked) && (
          <div className="access-workspace__dialog">
            <p>
              {target.kind === "user"
                ? "账号 " + target.row.username
                : "受影响史事 " + targetCount + " 篇"}
            </p>
            <FieldSelect
              label="目标访问等级"
              value={level}
              onChange={updateLevel}
              disabled={busy || blocked}
              options={levelOptions(
                target.kind === "user"
                  ? committeeAccessLevelOptions(identity.id, target.row)
                  : recordLevels,
              )}
            />
            {target.kind === "user" &&
              level === "1" &&
              !target.row.roster_exam_no && (
                <p role="alert">
                  该账号尚未完成班级身份认证，无法调整为 Lv.1。
                </p>
              )}
            {wideningPublished && (
              <div
                className="access-workspace__governance"
                role="group"
                aria-label="正式审议申请"
              >
                <p role="alert">
                  扩大正式史事的公开范围必须逐项提交独立审定；本次调整不会执行。
                </p>
                {mixedWidening ? (
                  <p role="alert">
                    本批含不同办理方式，请分别选择扩大公开范围和直接调整的史事，避免部分执行。
                  </p>
                ) : (
                  <>
                    <label>
                      申请理由及依据
                      <Textarea
                        value={governanceReason}
                        maxLength={500}
                        disabled={busy || blocked}
                        onChange={(event) => {
                          setGovernanceReason(event.currentTarget.value);
                          guard.markManualDirty();
                        }}
                      />
                    </label>
                    <label className="editorial-check">
                      <Checkbox
                        checked={majorDispute}
                        disabled={busy || blocked}
                        onChange={(event) => {
                          setMajorDispute(event.currentTarget.checked);
                          guard.markManualDirty();
                        }}
                      />{" "}
                      重大争议或较大影响需集体审议
                    </label>
                  </>
                )}
              </div>
            )}
            <p>
              {wideningPublished ? "申请将" : "确认将"}
              {target.kind === "user" ? "此账号" : targetCount + " 篇史事"}
              调整为 Lv.{level}？
            </p>
            {!targetQueryError && (
              <div
                className="access-workspace__scroll"
                role="region"
                aria-label="权限变更预览"
                tabIndex={0}
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">对象</th>
                      <th scope="col">当前等级</th>
                      <th scope="col">目标等级</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(target.kind === "user"
                      ? [
                          {
                            id: target.row.id,
                            label: target.row.username,
                            level: target.row.access_level,
                          },
                        ]
                      : target.rows.map((row) => ({
                          id: row.id,
                          label: row.title,
                          level: row.access_level,
                        }))
                    ).map((item) => (
                      <tr key={item.id}>
                        <td>{item.label}</td>
                        <td>Lv.{item.level}</td>
                        <td>Lv.{level}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>
                  逐项校验当前修订，失败项需重新读取核对，不会自动重复提交。
                  {target.kind === "user"
                    ? "仅改变内容访问等级，不改变职务和班级身份。"
                    : "仅改变史事公开范围，不改变史事内容及审核状态。"}
                </p>
                {target.kind === "user" && (
                  <p className="access-workspace__restricted">
                    办理依据：
                    {target.row.id === identity.id
                      ? "本人仅可降低访问等级"
                      : identity.role === "Chairperson"
                        ? "主任委员管理权限"
                        : identity.role === "ExecutiveDeputyChair"
                          ? "常务副主任仅可管理非主任账号"
                          : "仅可管理较低职务账号"}{" "}
                    · 当前修订 {target.row.revision}
                  </p>
                )}
              </div>
            )}
            {results && (
              <div className="access-workspace__result" role="status">
                <p>
                  成功 {results.filter((item) => !item.error).length} 条，失败{" "}
                  {results.filter((item) => item.error).length} 条。
                </p>
                {results.some((item) => item.error) && (
                  <ul>
                    {results
                      .filter((item) => item.error)
                      .map((item) => {
                        const title = targetQueryError
                          ? undefined
                          : target.kind === "user"
                            ? users.find((row) => row.id === item.id)?.username
                            : records.find((row) => row.id === item.id)?.title;
                        return (
                          <li key={item.id}>
                            #{item.id} {title && title + " · "}
                            {item.error}
                          </li>
                        );
                      })}
                  </ul>
                )}
              </div>
            )}
            {blocked && (
              <>
                <p role="alert">{notice}</p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void reload()}
                >
                  重新读取
                </Button>
              </>
            )}
            <div className="access-workspace__actions">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={closeTarget}
              >
                取消
              </Button>
              <Button
                type="button"
                disabled={
                  busy ||
                  blocked ||
                  (wideningPublished &&
                    (mixedWidening || !governanceReason.trim())) ||
                  level === "" ||
                  (target.kind === "user"
                    ? usersQuery.isError
                    : recordsQuery.isError) ||
                  (target.kind === "user" &&
                    (level === String(target.row.access_level) ||
                      (level === "1" && !target.row.roster_exam_no) ||
                      (target.row.id === identity.id &&
                        Number(level) > target.row.access_level)))
                }
                onClick={() => {
                  void (wideningPublished ? submitGovernance() : submit());
                }}
              >
                {busy
                  ? "正在提交"
                  : wideningPublished
                    ? "提交审议申请"
                    : "确认调整"}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </section>
  );
}
