import { SearchToolbar } from "@/components/ui/search-toolbar";
import { lazy, Suspense, useRef, useState, type FormEvent } from "react";
import { LoadingState } from "@/components/ui/loading-state";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { LEGACY_GRADES } from "@/app/legacy-routing";
import { ApiError } from "@/api/client";
import {
  canAssignCommitteeRole,
  canManageCommitteeUser,
  isHighestCommitteeRole,
} from "@/session/committee-roles";
import { permissionLabel } from "@/session/staff-roles";
import {
  auditActionLabel,
  auditActionOptions,
  personnelAuditSummary,
} from "./audit-labels";
import "./access-workspace.css";
import "./admin-directory-table.css";
import {
  EditorQueryState,
  queryData,
  roleAtLeast,
  useEditor,
  useEditorQuery,
  writeError,
} from "@/features/editorial/lifecycle";

import { FormField, Input, Select } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/states";
import "./system-workspace.css";

import { Button } from "@/components/ui/button";

const RoleReauth = lazy(() => import("@/features/editorial/PublicationReauth"));
const roles = [
  "user",
  "MaterialCollector",
  "DraftWriter",
  "Reviewer",
  "SupervisorGeneral",
  "DeputySupervisor",
  "Chairperson",
  "ExecutiveDeputyChair",
] as const;
const labels: Record<(typeof roles)[number], string> = {
  user: "普通用户",
  MaterialCollector: "执书委员",
  DraftWriter: "执笔委员",
  Reviewer: "审定委员",
  SupervisorGeneral: "总监制委员",
  DeputySupervisor: "副总监制委员",
  Chairperson: "主任委员",
  ExecutiveDeputyChair: "常务副主任委员",
};
const userRole = z.enum(roles);
const count = z.number().int().nonnegative();
const users = z.array(
  z
    .object({
      id: z.number().int().positive(),
      username: z.string(),
      role: userRole,
      access_level: count,
      revision: count,
      created_at: z.string().nullish(),
      roster_exam_no: z.union([z.string(), z.number()]).nullish(),
    })
    .transform(({ roster_exam_no, ...user }) => ({
      ...user,
      bound: !!roster_exam_no,
    })),
);
const logs = z.array(
  z.object({
    id: z.number().int().positive(),
    username: z.string().nullish(),
    action: z.string(),
    target_type: z.string().nullish(),
    target_id: z.number().nullish(),
    details: z.string().nullish(),
    created_at: z.string().nullish(),
  }),
);
const logPage = z.object({
  items: logs,
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: count,
  hasMore: z.boolean(),
});
type AuditRow = z.infer<typeof logs>[number];
const config = z.object({
  users: count,
  records: count,
  materials: count,
  roles: z.array(userRole),
  defaultGrade: z.enum(LEGACY_GRADES),
  configRevision: count,
});
class VerifiedCreationMismatch extends Error {}

function useAction() {
  const { runPending } = useEditor();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    error: boolean;
  }>();
  const [stale, setStale] = useState(false);
  async function run(
    action: () => Promise<unknown>,
    success: string,
    registration = false,
    handleDenied?: (error: unknown) => boolean,
  ) {
    if (lock.current || stale) return;
    lock.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      await runPending(action);
      setFeedback({ message: success, error: false });
    } catch (error) {
      if (handleDenied?.(error)) return;
      if (
        !(error instanceof ApiError) ||
        error.status >= 500 ||
        (!registration && error.status === 409)
      )
        setStale(true);
      setFeedback({
        message:
          error instanceof VerifiedCreationMismatch
            ? "服务器返回的账号或角色与申请不同。请核对用户列表；不会再次提交。"
            : registration
              ? error instanceof ApiError && error.status === 409
                ? "用户名已被占用。"
                : error instanceof ApiError && error.status < 500
                  ? writeError(error)
                  : "未确认账号创建结果，请先刷新用户列表核对。"
              : writeError(error),
        error: true,
      });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function reload(read: () => Promise<boolean>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (await runPending(read)) {
        setStale(false);
        setFeedback({ message: "已重新读取，请核对后再提交。", error: false });
      } else setFeedback({ message: "重新读取失败，暂不保存。", error: true });
    } catch {
      setFeedback({ message: "重新读取失败，暂不保存。", error: true });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function notice() {
    return (
      feedback && (
        <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>
      )
    );
  }
  return { run, reload, notice, busy, stale };
}
function UserWorkspace() {
  const {
    identity,
    read,
    write,
    epoch,
    clearDirty,
    confirmDiscard,
    beginFormSave,
    commitFormSave,
  } = useEditor();
  const client = useQueryClient();
  const list = useEditorQuery(["system-users"], "/api/users", users);
  const rows = queryData(list);
  const action = useAction();
  const [edit, setEdit] = useState<{ id: number; revision: number } | null>(
    null,
  );
  const [showAdd, setShowAdd] = useState(false);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [boundFilter, setBoundFilter] = useState("");
  const [levelFilter, setLevelFilter] = useState("");
  const [roleChoice, setRoleChoice] = useState<(typeof roles)[number]>("user");
  const [roleReauth, setRoleReauth] = useState<{
    id: number;
    revision: number;
    from: (typeof roles)[number];
    phase: "confirm" | "cancelled" | "confirmed";
  } | null>(null);
  const activeIntent =
    roleReauth && edit?.id === roleReauth.id && roleChoice === "user"
      ? roleReauth
      : null;
  const target = activeIntent
    ? rows?.find((row) => row.id === activeIntent.id)
    : undefined;
  const staleIntent =
    !!activeIntent &&
    (!target ||
      target.role !== activeIntent.from ||
      target.revision !== activeIntent.revision ||
      edit?.revision !== activeIntent.revision);
  const visible = rows?.filter(
    (row) =>
      row.id === edit?.id ||
      ((!search.trim() ||
        row.username
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase())) &&
        (!roleFilter || row.role === roleFilter) &&
        (!boundFilter || row.bound === (boundFilter === "bound")) &&
        (!levelFilter ||
          (isHighestCommitteeRole(row.role)
            ? "committee"
            : String(row.access_level)) === levelFilter)),
  );
  // Match the approved server role boundary. Access level is a separate dimension.
  const canAssignRole = (role: (typeof roles)[number]) =>
    canAssignCommitteeRole(identity.role, role);
  const creationRoles = roles.filter(canAssignRole);
  const editingRoles = creationRoles;
  function canManage(user: z.infer<typeof users>[number]) {
    return canManageCommitteeUser(identity, user);
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.busy || action.stale || list.isError) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const username = String(data.get("username") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const selected = userRole.safeParse(data.get("role"));
    data.delete("password");
    // Never retain a password after submission; keep non-sensitive fields for correction.
    const passwordField = form.elements.namedItem("password");
    if (passwordField instanceof HTMLInputElement) passwordField.value = "";
    if (!selected.success || !creationRoles.includes(selected.data)) return;
    const role = selected.data;
    void action.run(
      async () => {
        const result = await read(
          "/api/auth/register",
          z.object({
            id: z.number().int().positive(),
            username: z.string(),
            role: userRole,
          }),
          {
            method: "POST",
            body: JSON.stringify({ username, password, role }),
          },
        );
        if (result.username !== username || result.role !== role)
          throw new VerifiedCreationMismatch();
        await client.invalidateQueries({
          queryKey: ["editor", identity.id, epoch],
          refetchType: "none",
        });
        const fresh = await list.refetch();
        if (
          !fresh.isSuccess ||
          !fresh.data.some(
            (entry) =>
              entry.id === result.id &&
              entry.username === username &&
              entry.role === role,
          )
        )
          throw new Error("创建结果尚未在新用户列表中核实");
        clearDirty();
        setShowAdd(false);
      },
      "账号已创建。",
      true,
    );
  }
  return (
    <section className="editorial-panel">
      <header className="admin-workspace-heading">
        <h2>用户管理</h2>
        <p>
          账号角色决定编纂工作职责；内容访问等级单独管理。班级身份不随角色变更而自动绑定。
        </p>
      </header>
      {rows && (
        <p>
          共 {rows.length} 个账号 · 已绑定{" "}
          {rows.filter((row) => row.bound).length} · 委员{" "}
          {rows.filter((row) => row.role !== "user").length}
        </p>
      )}
      <SearchToolbar
        title="账号"
        fields={{
          search: {
            label: "搜索账号",
            value: search,
            placeholder: "按用户名搜索",
          },
          role: {
            label: "筛选职务角色",
            value: roleFilter,
            options: [
              ["", "全部职务"],
              ...roles.map((role) => [role, labels[role]] as const),
            ],
          },
          level: {
            label: "筛选职员访问等级",
            value: levelFilter,
            options: [
              ["", "全部访问等级"],
              ["committee", "委员会最高权限"],
              ...[0, 1, 2, 3, 4, 5].map(
                (value) => [String(value), `Lv.${value}`] as const,
              ),
            ],
          },
          bound: {
            label: "筛选班级绑定",
            value: boundFilter,
            options: [
              ["", "全部身份状态"],
              ["bound", "已绑定"],
              ["unbound", "未绑定"],
            ],
          },
        }}
        count={visible?.length}
        onApply={(next) => {
          setSearch(next.search);
          setRoleFilter(next.role);
          setLevelFilter(next.level);
          setBoundFilter(next.bound);
        }}
        actions={
          <>
            <Button
              variant="default"
              size="sm"
              type="button"
              disabled={action.busy}
              onClick={() => {
                if (!confirmDiscard()) return;
                setEdit(null);
                setShowAdd(!showAdd);
              }}
            >
              {showAdd ? "取消创建" : "创建委员账号"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={action.busy}
              onClick={() => {
                if (!confirmDiscard(true)) return;
                void action.reload(async () => {
                  const result = await list.refetch();
                  if (!result.isSuccess) return false;
                  clearDirty();
                  setEdit(null);
                  setShowAdd(false);
                  return true;
                });
              }}
            >
              刷新用户
            </Button>
          </>
        }
      />
      {action.notice()}
      {showAdd && (
        <form className="editorial-form" method="post" onSubmit={create}>
          <label>
            用户名
            <Input
              name="username"
              disabled={action.busy}
              required
              minLength={2}
              maxLength={50}
              autoComplete="off"
            />
          </label>
          <label>
            初始密码
            <Input
              name="password"
              disabled={action.busy}
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
            />
          </label>
          <label>
            角色
            <Select name="role" disabled={action.busy}>
              {creationRoles.map((role) => (
                <option key={role} value={role}>
                  {labels[role]}
                </option>
              ))}
            </Select>
          </label>
          <Button
            variant="default"
            type="submit"
            disabled={action.busy || action.stale || list.isError}
          >
            创建账号
          </Button>
        </form>
      )}
      {!rows ? (
        <EditorQueryState query={list} label="用户" />
      ) : (
        <div
          className="access-workspace__scroll admin-directory-table"
          role="region"
          aria-label="职员管理表格"
          tabIndex={0}
        >
          <table className="system-adaptive-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  账号
                </th>
                <th scope="col" role="columnheader">
                  职务角色
                </th>
                <th scope="col" role="columnheader">
                  访问等级
                </th>
                <th scope="col" role="columnheader">
                  创建时间
                </th>
                <th scope="col" role="columnheader">
                  操作
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {visible?.map((row) => (
                <tr key={row.id} role="row">
                  <td role="cell" data-label="账号">
                    {row.username}
                    {row.bound && (
                      <small className="admin-directory-table__muted admin-directory-table__secondary">
                        已绑定班级身份
                      </small>
                    )}
                  </td>
                  <td role="cell" data-label="职务角色">
                    {labels[row.role]}
                  </td>
                  <td role="cell" data-label="访问等级">
                    {permissionLabel(row.role, row.access_level)}
                  </td>
                  <td role="cell" data-label="创建时间">
                    {row.created_at ? (
                      <time dateTime={row.created_at}>{row.created_at}</time>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td role="cell" data-label="操作">
                    {canManage(row) && (
                      <div className="admin-directory-table__actions">
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          disabled={action.busy || action.stale || list.isError}
                          onClick={() => {
                            if (!confirmDiscard()) return;
                            setShowAdd(false);
                            setRoleChoice(row.role);
                            setRoleReauth(null);
                            setEdit({ id: row.id, revision: row.revision });
                          }}
                        >
                          改角色
                        </Button>
                        {!row.bound && (
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            disabled={
                              action.busy || action.stale || list.isError
                            }
                            onClick={() => {
                              if (
                                !confirmDiscard() ||
                                !window.confirm(
                                  "确认停用这个账号？账号将不能继续登录；既有史事及审计记录不随之删除。",
                                )
                              )
                                return;
                              void action.run(async () => {
                                await write(
                                  "/api/users/" + row.id,
                                  "DELETE",
                                  undefined,
                                  row.revision,
                                  true,
                                );
                                const fresh = await list.refetch();
                                if (
                                  !fresh.isSuccess ||
                                  fresh.data.some((item) => item.id === row.id)
                                )
                                  throw new Error("停用结果尚未核实");
                              }, "账号已停用。");
                            }}
                          >
                            停用
                          </Button>
                        )}
                      </div>
                    )}
                    {edit?.id === row.id && canManage(row) && (
                      <>
                        <form
                          className="editorial-form admin-directory-table__form"
                          method="post"
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (
                              list.isError ||
                              (activeIntent &&
                                (staleIntent ||
                                  activeIntent.phase !== "confirmed"))
                            )
                              return;
                            const element = event.currentTarget;
                            const role = userRole.safeParse(
                              new FormData(element).get("role"),
                            );
                            if (
                              !role.success ||
                              !editingRoles.includes(role.data)
                            )
                              return;
                            const submitted = beginFormSave(element);
                            void action.run(
                              async () => {
                                await write(
                                  "/api/users/" + row.id + "/role",
                                  "PUT",
                                  { role: role.data },
                                  edit.revision,
                                  true,
                                );
                                const fresh = await list.refetch();
                                const actual = fresh.isSuccess
                                  ? fresh.data.find(
                                      (item) => item.id === row.id,
                                    )
                                  : undefined;
                                if (
                                  !actual ||
                                  actual.role !== role.data ||
                                  actual.revision <= edit.revision
                                )
                                  throw new Error("角色更新结果尚未核实");
                                if (commitFormSave(submitted)) {
                                  setRoleReauth(null);
                                  setEdit(null);
                                }
                              },
                              "角色已更新。",
                              false,
                              (error) => {
                                if (
                                  role.data !== "user" ||
                                  row.role === "user" ||
                                  !(error instanceof ApiError) ||
                                  error.status !== 401 ||
                                  error.code !== "REAUTH_REQUIRED" ||
                                  error.reauthPurpose !== "permission_change"
                                )
                                  return false;
                                setRoleReauth({
                                  id: row.id,
                                  revision: edit.revision,
                                  from: row.role,
                                  phase: "confirm",
                                });
                                return true;
                              },
                            );
                          }}
                        >
                          <label>
                            新角色
                            <Select
                              name="role"
                              value={roleChoice}
                              onChange={(event) => {
                                const result = userRole.safeParse(
                                  event.currentTarget.value,
                                );
                                if (result.success) {
                                  setRoleChoice(result.data);
                                  setRoleReauth(null);
                                }
                              }}
                              disabled={action.busy}
                            >
                              {editingRoles.map((role) => (
                                <option key={role} value={role}>
                                  {labels[role]}
                                </option>
                              ))}
                            </Select>
                          </label>
                          <p>
                            原职务：{labels[row.role]} → 新职务：
                            {labels[roleChoice]}
                            。内容等级与班级身份保持独立。当前修订{" "}
                            {edit.revision}
                            ；保存时由服务端重新核验权限并登记前后变化。
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            type="submit"
                            disabled={
                              action.busy ||
                              action.stale ||
                              list.isError ||
                              roleChoice === row.role ||
                              (!!activeIntent &&
                                (staleIntent ||
                                  activeIntent.phase !== "confirmed"))
                            }
                          >
                            保存角色
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            disabled={action.busy}
                            onClick={() => {
                              if (confirmDiscard()) {
                                setRoleReauth(null);
                                setEdit(null);
                              }
                            }}
                          >
                            取消
                          </Button>
                        </form>
                        {activeIntent && staleIntent && (
                          <p role="alert">
                            目标账号或修订已变化，原确认不得用于新状态。请保留原选择，取消后重新核对。
                          </p>
                        )}
                        {activeIntent &&
                          !staleIntent &&
                          activeIntent.phase === "confirm" && (
                            <Suspense
                              fallback={
                                <LoadingState label="正在加载身份确认" />
                              }
                            >
                              <RoleReauth
                                purpose="permission_change"
                                confirmed={() =>
                                  setRoleReauth({
                                    ...activeIntent,
                                    phase: "confirmed",
                                  })
                                }
                                cancel={() =>
                                  setRoleReauth({
                                    ...activeIntent,
                                    phase: "cancelled",
                                  })
                                }
                              />
                            </Suspense>
                          )}
                        {activeIntent &&
                          !staleIntent &&
                          activeIntent.phase === "cancelled" && (
                            <p role="status">
                              未完成身份确认，原角色选择保留。{" "}
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() =>
                                  setRoleReauth({
                                    ...activeIntent,
                                    phase: "confirm",
                                  })
                                }
                              >
                                重新确认身份
                              </Button>
                            </p>
                          )}
                        {activeIntent &&
                          !staleIntent &&
                          activeIntent.phase === "confirmed" && (
                            <p role="status">
                              身份确认已完成，尚未修改角色。请核对目标账号和原修订并主动保存角色。
                            </p>
                          )}
                      </>
                    )}
                    {!canManage(row) && (
                      <span className="admin-directory-table__muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {!visible?.length && (
                <tr role="row">
                  <td role="cell" colSpan={5}>
                    没有匹配的账号。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LogsWorkspace() {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [action, setAction] = useState("");
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: "50" });
  if (keyword.trim()) params.set("q", keyword.trim());
  if (action) params.set("action", action);
  const query = useEditorQuery(
    ["logs", page, keyword, action],
    "/api/logs?" + params,
    logPage,
  );
  const list = queryData(query);
  const pageCount = Math.max(1, Math.ceil((list?.total ?? 0) / 50));
  const detail = list?.items.find((row) => row.id === selected?.id);
  return (
    <section className="editorial-panel system-log-workspace">
      <header className="admin-workspace-heading">
        <h2>操作日志</h2>
        <p>按账号、操作或对象类型查找审计记录。详情仅在授权会话中显示。</p>
      </header>
      <SearchToolbar
        title="操作日志"
        fields={{
          keyword: {
            label: "关键词",
            value: keyword,
            placeholder: "账号、操作代码或对象类型",
            maxLength: 100,
          },
          action: {
            label: "操作类型",
            value: action,
            options: [["", "全部操作"], ...auditActionOptions],
          },
        }}
        count={list?.total}
        onApply={(values) => {
          setPage(1);
          setKeyword(values.keyword);
          setAction(values.action);
          setSelected(null);
        }}
        actions={
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={query.isFetching}
            onClick={() => {
              setSelected(null);
              void query.refetch();
            }}
          >
            刷新日志
          </Button>
        }
      />
      {!list ? (
        <EditorQueryState query={query} label="日志" />
      ) : (
        <>
          {list.items.length ? (
            <div
              className="access-workspace__scroll admin-directory-table"
              role="region"
              aria-label="操作日志表格"
              tabIndex={0}
            >
              <table
                className="system-adaptive-table system-adaptive-table--logs"
                role="table"
                aria-label="操作日志"
              >
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">
                      时间
                    </th>
                    <th scope="col" role="columnheader">
                      操作
                    </th>
                    <th scope="col" role="columnheader">
                      账号
                    </th>
                    <th scope="col" role="columnheader">
                      对象
                    </th>
                    <th scope="col" role="columnheader">
                      详情
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {list.items.map((row) => (
                    <tr role="row" key={row.id}>
                      <td role="cell" data-label="时间">
                        {row.created_at || "未记录时间"}
                      </td>
                      <td role="cell" data-label="操作">
                        {auditActionLabel(row.action)}
                      </td>
                      <td role="cell" data-label="账号">
                        {row.username || "系统"}
                      </td>
                      <td role="cell" data-label="对象">
                        {row.target_type || "—"}
                        {row.target_id ? " #" + row.target_id : ""}
                      </td>
                      <td role="cell" data-label="详情">
                        <Button
                          size="sm"
                          variant="outline"
                          type="button"
                          onClick={() => setSelected(row)}
                        >
                          查看日志详情
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="暂无匹配的操作日志"
              description={
                keyword || action
                  ? "可以调整搜索条件后重试。"
                  : "新的操作记录将在这里显示。"
              }
            />
          )}
          <nav className="system-log-pagination" aria-label="日志分页">
            <span role="status">
              第 {list.page}/{pageCount} 页
            </span>
            <div>
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1 || query.isFetching}
                type="button"
                onClick={() => {
                  setSelected(null);
                  setPage((value) => value - 1);
                }}
              >
                上一页
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!list.hasMore || query.isFetching}
                type="button"
                onClick={() => {
                  setSelected(null);
                  setPage((value) => value + 1);
                }}
              >
                下一页
              </Button>
            </div>
          </nav>
        </>
      )}
      {detail && (
        <Dialog
          title="操作日志详情"
          open
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
        >
          <dl className="system-log-details">
            <dt>操作</dt>
            <dd>
              {auditActionLabel(detail.action)}（{detail.action}）
            </dd>
            <dt>时间</dt>
            <dd>{detail.created_at || "未记录时间"}</dd>
            <dt>账号</dt>
            <dd>{detail.username || "系统"}</dd>
            <dt>对象</dt>
            <dd>
              {detail.target_type || "—"}
              {detail.target_id ? " #" + detail.target_id : ""}
            </dd>
            <dt>审计详情</dt>
            <dd className="editorial-prose">
              {(() => {
                const change = personnelAuditSummary(detail.details);
                return change ? (
                  <dl className="system-log-details">
                    <dt>{change.field}</dt>
                    <dd>{change.change}</dd>
                    <dt>服务端办理依据</dt>
                    <dd>{change.basis}</dd>
                    <dt>基准修订</dt>
                    <dd>{change.revision}</dd>
                  </dl>
                ) : (
                  detail.details || "无详细记录"
                );
              })()}
            </dd>
          </dl>
        </Dialog>
      )}
    </section>
  );
}

function ConfigWorkspace() {
  const query = useEditorQuery(["system-config"], "/api/config", config);
  const editor = useEditor();
  const queryClient = useQueryClient();
  const data = query.isError ? undefined : queryData(query);
  const [selected, setSelected] = useState<
    (typeof LEGACY_GRADES)[number] | null
  >(null);
  const [confirmation, setConfirmation] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const action = useAction();
  const choice = selected ?? data?.defaultGrade;
  const changed = !!data && choice !== data.defaultGrade;
  function save() {
    if (!data || !choice || !changed || action.busy || action.stale) return;
    setConfirmation(false);
    const expected = choice,
      revision = data.configRevision;
    const token = editor.beginFormSave(form.current ?? undefined);
    void action.run(async () => {
      await editor.write(
        "/api/config",
        "PUT",
        { defaultGrade: expected },
        revision,
        true,
      );
      const actual = await editor.read("/api/config", config);
      if (actual.defaultGrade !== expected || actual.configRevision <= revision)
        throw new Error("默认学期保存尚未核对。");
      if (!editor.commitFormSave(token))
        throw new Error("已核对提交值，后续修改尚未保存。");
      editor.clearManualDirty();
      setSelected(null);
      editor.refreshQueries();
      void queryClient.invalidateQueries({
        queryKey: ["archive-public-config"],
      });
    }, "首页默认学期已更新并核对。");
  }
  return (
    <section className="access-workspace system-workspace">
      <header className="access-workspace__heading admin-workspace-heading">
        <div>
          <h1>系统配置</h1>
          <p>查看当前系统状态与公开首页配置。</p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={action.busy}
          onClick={() => {
            if (!editor.confirmDiscard(true)) return;
            void action.reload(async () => {
              const result = await query.refetch();
              if (!result.isSuccess) return false;
              editor.clearManualDirty();
              setSelected(null);
              return true;
            });
          }}
        >
          重新读取配置
        </Button>
      </header>
      {action.notice()}
      {!data ? (
        <EditorQueryState query={query} label="系统配置" />
      ) : (
        <>
          <section className="system-section">
            <h2>系统概况</h2>
            <dl className="editorial-controls">
              <div>
                <dt>注册用户</dt>
                <dd>{data.users}</dd>
              </div>
              <div>
                <dt>可访问史事</dt>
                <dd>{data.records}</dd>
              </div>
              <div>
                <dt>素材总数</dt>
                <dd>{data.materials}</dd>
              </div>
            </dl>
            <h3>角色体系（只读）</h3>
            <p>{data.roles.map((role) => labels[role]).join("、")}</p>
          </section>
          <section className="system-section">
            <h2>首页展示</h2>
            <p>
              当前首页默认学期：<strong>{data.defaultGrade}</strong> · 配置修订{" "}
              {data.configRevision}
            </p>
            <form
              ref={form}
              className="editorial-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (changed && !action.busy && !action.stale)
                  setConfirmation(true);
              }}
            >
              <FormField label="首页默认学期">
                <Select
                  name="grade"
                  value={choice ?? data.defaultGrade}
                  disabled={action.busy || action.stale}
                  onChange={(event) => {
                    const value = z
                      .enum(LEGACY_GRADES)
                      .safeParse(event.currentTarget.value);
                    if (!value.success) return;
                    setSelected(value.data);
                    if (value.data === data.defaultGrade)
                      editor.clearManualDirty();
                    else editor.markManualDirty();
                  }}
                >
                  {LEGACY_GRADES.map((grade) => (
                    <option key={grade}>{grade}</option>
                  ))}
                </Select>
              </FormField>
              <p>仅影响首页默认展示学期，不修改现有史事或其他访问权限。</p>
              <div className="editorial-actions">
                <Button
                  type="submit"
                  disabled={!changed || action.busy || action.stale}
                >
                  {action.busy ? "保存并核对中…" : "保存默认学期"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!changed || action.busy}
                  onClick={() => {
                    setSelected(null);
                    editor.clearManualDirty();
                  }}
                >
                  恢复当前配置
                </Button>
              </div>
            </form>
          </section>
        </>
      )}
      <Dialog
        title="确认修改首页默认学期"
        open={confirmation}
        onOpenChange={(open) => {
          if (!open) setConfirmation(false);
        }}
      >
        {data && (
          <>
            <p>
              当前：{data.defaultGrade}；拟调整为：<strong>{choice}</strong>
              。这将改变访客打开首页时默认展示的学期。
            </p>
            <div className="editorial-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmation(false)}
              >
                取消
              </Button>
              <Button type="button" onClick={save}>
                确认修改
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </section>
  );
}

export function SystemWorkspace({
  mode,
}: {
  mode: "users" | "logs" | "config";
}) {
  const { identity } = useEditor();
  const allowed =
    mode === "users"
      ? roleAtLeast(identity.role, "SupervisorGeneral")
      : isHighestCommitteeRole(identity.role);
  if (!allowed) return <p role="alert">当前角色无权访问此面板。</p>;
  return mode === "users" ? (
    <UserWorkspace />
  ) : mode === "logs" ? (
    <LogsWorkspace />
  ) : (
    <ConfigWorkspace />
  );
}
