import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { LEGACY_GRADES } from "@/app/legacy-routing";
import { ApiError } from "@/api/client";
import {
  COMMITTEE_ROLE_LEVELS,
  isHighestCommitteeRole,
} from "@/session/committee-roles";
import { permissionLabel } from "@/session/staff-roles";
import { auditActionLabel } from "./audit-labels";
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

import { Input, Select } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";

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
const config = z.object({
  users: count,
  records: count,
  materials: count,
  roles: z.array(userRole),
  defaultGrade: z.enum(LEGACY_GRADES),
  configRevision: count,
});
class VerifiedCreationMismatch extends Error {}
const level = (role: string) => COMMITTEE_ROLE_LEVELS[role] ?? 0;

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
  ) {
    if (lock.current || stale) return;
    lock.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      await runPending(action);
      setFeedback({ message: success, error: false });
    } catch (error) {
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
  const { identity, read, write, epoch, clearDirty, confirmDiscard } =
    useEditor();
  const client = useQueryClient();
  const list = useEditorQuery(["system-users"], "/api/users", users);
  const rows = queryData(list);
  const action = useAction();
  const [edit, setEdit] = useState<{ id: number; revision: number } | null>(
    null,
  );
  const [showAdd, setShowAdd] = useState(false);
  const director = isHighestCommitteeRole(identity.role);
  const creationRoles = director ? roles : roles.slice(0, 4);
  const editingRoles = director
    ? roles
    : roles.filter((role) => level(role) < level(identity.role));
  function canManage(user: z.infer<typeof users>[number]) {
    return (
      user.id !== identity.id &&
      (director ||
        (level(user.role) < level(identity.role) &&
          !(
            identity.role === "DeputySupervisor" &&
            user.role === "SupervisorGeneral"
          )))
    );
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.busy || action.stale) return;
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
      <h2>用户管理</h2>
      <p>账号角色和内容访问等级分别管理。</p>
      {action.notice()}
      <div className="editorial-actions">
        <Button
          variant="unstyled"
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
          variant="unstyled"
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
      </div>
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
            variant="unstyled"
            type="submit"
            disabled={action.busy || action.stale}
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
          <table>
            <thead>
              <tr>
                <th scope="col">账号</th>
                <th scope="col">职务角色</th>
                <th scope="col">访问等级</th>
                <th scope="col">创建时间</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    {row.username}
                    {row.bound && (
                      <small className="admin-directory-table__muted admin-directory-table__secondary">
                        已绑定班级身份
                      </small>
                    )}
                  </td>
                  <td>{labels[row.role]}</td>
                  <td>{permissionLabel(row.role, row.access_level)}</td>
                  <td>
                    {row.created_at ? (
                      <time dateTime={row.created_at}>{row.created_at}</time>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {canManage(row) && (
                      <div className="admin-directory-table__actions">
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          disabled={action.busy || action.stale}
                          onClick={() => {
                            if (!confirmDiscard()) return;
                            setShowAdd(false);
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
                            disabled={action.busy || action.stale}
                            onClick={() => {
                              if (window.confirm("确认停用这个账号？"))
                                void action.run(
                                  () =>
                                    write(
                                      "/api/users/" + row.id,
                                      "DELETE",
                                      undefined,
                                      row.revision,
                                    ),
                                  "账号已停用。",
                                );
                            }}
                          >
                            停用
                          </Button>
                        )}
                      </div>
                    )}
                    {edit?.id === row.id && canManage(row) && (
                      <form
                        className="editorial-form admin-directory-table__form"
                        method="post"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const role = userRole.safeParse(
                            new FormData(event.currentTarget).get("role"),
                          );
                          if (
                            !role.success ||
                            !editingRoles.includes(role.data)
                          )
                            return;
                          void action.run(async () => {
                            await write(
                              "/api/users/" + row.id + "/role",
                              "PUT",
                              { role: role.data },
                              edit.revision,
                            );
                            clearDirty();
                            setEdit(null);
                          }, "角色已更新。");
                        }}
                      >
                        <label>
                          新角色
                          <Select
                            name="role"
                            defaultValue={row.role}
                            disabled={action.busy}
                          >
                            {editingRoles.map((role) => (
                              <option key={role} value={role}>
                                {labels[role]}
                              </option>
                            ))}
                          </Select>
                        </label>
                        <Button
                          variant="outline"
                          size="sm"
                          type="submit"
                          disabled={action.busy || action.stale}
                        >
                          保存角色
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          type="button"
                          disabled={action.busy}
                          onClick={() => {
                            if (confirmDiscard()) setEdit(null);
                          }}
                        >
                          取消
                        </Button>
                      </form>
                    )}
                    {!canManage(row) && (
                      <span className="admin-directory-table__muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={5}>暂无账号。</td>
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
  const query = useEditorQuery(["logs"], "/api/logs?limit=200", logs);
  const list = queryData(query);
  return (
    <section className="editorial-panel">
      <h2>操作日志</h2>
      <Button
        variant="unstyled"
        type="button"
        onClick={() => {
          void query.refetch();
        }}
      >
        刷新日志
      </Button>
      {!list ? (
        <EditorQueryState query={query} label="日志" />
      ) : (
        <ul className="editorial-list">
          {list.map((row) => (
            <li key={row.id} className="editorial-card">
              <h3>{auditActionLabel(row.action)}</h3>
              <p>
                {row.username || "系统"} · {row.created_at || "未记录时间"}
              </p>
              {row.target_type && (
                <p>
                  {row.target_type}
                  {row.target_id ? " #" + row.target_id : ""}
                </p>
              )}
              {row.details && <p className="editorial-prose">{row.details}</p>}
            </li>
          ))}
          {!list.length && <li>暂无操作日志。</li>}
        </ul>
      )}
    </section>
  );
}

function ConfigWorkspace() {
  const query = useEditorQuery(["system-config"], "/api/config", config);
  const { write, clearDirty, confirmDiscard } = useEditor();
  const queryClient = useQueryClient();
  const data = queryData(query);
  const [reloadVersion, setReloadVersion] = useState(0);
  const action = useAction();
  return (
    <section className="editorial-panel">
      <h2>系统配置</h2>
      {action.notice()}
      {!data ? (
        <EditorQueryState query={query} label="系统配置" />
      ) : (
        <>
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
          <h3>可用角色</h3>
          <p>{data.roles.map((role) => labels[role]).join("、")}</p>
          <form
            className="editorial-form"
            key={data.configRevision + ":" + reloadVersion}
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              const value = z
                .enum(LEGACY_GRADES)
                .safeParse(new FormData(event.currentTarget).get("grade"));
              if (!value.success) return;
              void action.run(async () => {
                await write(
                  "/api/config",
                  "PUT",
                  { defaultGrade: value.data },
                  data.configRevision,
                );
                clearDirty();
                void queryClient.invalidateQueries({
                  queryKey: ["archive-public-config"],
                });
              }, "首页默认学期已更新。");
            }}
          >
            <label>
              首页默认学期
              <Select
                name="grade"
                defaultValue={data.defaultGrade}
                disabled={action.busy}
              >
                {LEGACY_GRADES.map((grade) => (
                  <option key={grade}>{grade}</option>
                ))}
              </Select>
            </label>
            <Button
              variant="unstyled"
              type="submit"
              disabled={action.busy || action.stale}
            >
              保存默认学期
            </Button>
            <Button
              variant="unstyled"
              type="button"
              disabled={action.busy}
              onClick={() => {
                if (!confirmDiscard(true)) return;
                void action.reload(async () => {
                  const result = await query.refetch();
                  if (!result.isSuccess) return false;
                  clearDirty();
                  setReloadVersion((version) => version + 1);
                  return true;
                });
              }}
            >
              重新读取配置
            </Button>
          </form>
        </>
      )}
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
