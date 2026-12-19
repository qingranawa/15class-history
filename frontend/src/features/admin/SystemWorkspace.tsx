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
import { EditorQueryState, queryData, roleAtLeast, useEditor, useEditorQuery, writeError } from "@/features/editorial/lifecycle";

import { Input, Select } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";

const roles = ["user", "MaterialCollector", "DraftWriter", "Reviewer", "SupervisorGeneral", "DeputySupervisor", "Chairperson", "ExecutiveDeputyChair"] as const;
const labels: Record<(typeof roles)[number], string> = {
  user: "普通用户", MaterialCollector: "执书委员", DraftWriter: "执笔委员", Reviewer: "审定委员",
  SupervisorGeneral: "总监制委员", DeputySupervisor: "副总监制委员", Chairperson: "主任委员", ExecutiveDeputyChair: "常务副主任委员",
};
const labelsAction = new Map([
  ["login", "登录"], ["create_user", "创建用户"], ["delete_user", "停用用户"], ["change_role", "修改角色"],
  ["create_record", "创建史事"], ["update_record", "更新史事"], ["delete_record", "删除史事"],
  ["submit_review", "提交审核"], ["approve_record", "审核通过"], ["reject_record", "审核驳回"],
  ["create_character", "创建人物"], ["update_character", "更新人物"], ["delete_character", "删除人物"],
  ["create_material", "上传素材"], ["update_material", "修改素材"], ["delete_material", "删除素材"],
  ["update_material_decision", "更新投稿采纳结果"], ["update_config", "更新系统配置"],
]);
const userRole = z.enum(roles);
const count = z.number().int().nonnegative();
const users = z.array(z.object({
  id: z.number().int().positive(), username: z.string(), role: userRole, access_level: count, revision: count,
  created_at: z.string().nullish(), roster_exam_no: z.union([z.string(), z.number()]).nullish(),
}).transform(({ roster_exam_no, ...user }) => ({ ...user, bound: !!roster_exam_no })));
const logs = z.array(z.object({
  id: z.number().int().positive(), username: z.string().nullish(), action: z.string(),
  target_type: z.string().nullish(), target_id: z.number().nullish(), details: z.string().nullish(), created_at: z.string().nullish(),
}));
const config = z.object({
  users: count, records: count, materials: count, roles: z.array(userRole),
  defaultGrade: z.enum(LEGACY_GRADES), configRevision: count,
});
class VerifiedCreationMismatch extends Error {}
const level = (role: string) => COMMITTEE_ROLE_LEVELS[role] ?? 0;

function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();
  const [stale, setStale] = useState(false);
  async function run(action: () => Promise<unknown>, success: string, registration = false) {
    if (lock.current || stale) return;
    lock.current = true; setBusy(true); setFeedback(undefined);
    try { await action(); setFeedback({ message: success, error: false }); }
    catch (error) {
      if (error instanceof ApiError && error.status === 409 && !registration) setStale(true);
      setFeedback({
        message: error instanceof VerifiedCreationMismatch
          ? "服务器返回的账号或角色与申请不同。请核对用户列表；不会再次提交。"
          : registration
          ? error instanceof ApiError && error.status === 409 ? "用户名已被占用。" : "未确认账号创建结果，请先刷新用户列表核对。"
          : writeError(error),
        error: true,
      });
    } finally { lock.current = false; setBusy(false); }
  }
  function notice() { return feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>; }
  return { run, notice, busy, stale, clearStale: () => setStale(false) };
}
function UserWorkspace() {
  const { identity, read, write, epoch } = useEditor();
  const client = useQueryClient();
  const list = useEditorQuery(["system-users"], "/api/users", users);
  const rows = queryData(list);
  const action = useAction();
  const [edit, setEdit] = useState<{ id: number; revision: number } | null>(null);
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
    const form = event.currentTarget;
    const data = new FormData(form);
    const username = String(data.get("username") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const selected = userRole.safeParse(data.get("role"));
    data.delete("password"); form.reset();
    if (!selected.success || !creationRoles.includes(selected.data)) return;
    const role = selected.data;
    void action.run(async () => {
      const result = await read("/api/auth/register", z.object({ id: z.number().int().positive(), username: z.string(), role: userRole }), {
        method: "POST", body: JSON.stringify({ username, password, role }),
      });
      setShowAdd(false);
      await client.invalidateQueries({ queryKey: ["editor", identity.id, epoch] });
      if (result.username !== username || result.role !== role) throw new VerifiedCreationMismatch();
    }, "账号已创建。", true);
  }
  return (
    <section className="editorial-panel">
      <h2>用户管理</h2>
      <p>账号角色和内容访问等级分别管理。</p>
      {action.notice()}
      <div className="editorial-actions">
        <Button variant="unstyled"
          type="button"
          disabled={action.busy}
          onClick={() => setShowAdd(!showAdd)}
        >
          {showAdd ? "取消创建" : "创建委员账号"}
        </Button>
        <Button variant="unstyled"
          type="button"
          disabled={action.busy}
          onClick={() => {
            setEdit(null);
            void list.refetch().then(() => action.clearStale());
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
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
            />
          </label>
          <label>
            角色
            <Select name="role">
              {creationRoles.map((role) => (
                <option key={role} value={role}>
                  {labels[role]}
                </option>
              ))}
            </Select>
          </label>
          <Button variant="unstyled" type="submit" disabled={action.busy || action.stale}>
            创建账号
          </Button>
        </form>
      )}
      {!rows ? (
        <EditorQueryState query={list} label="用户" />
      ) : (
        <ul className="editorial-list">
          {rows.map((row) => (
            <li key={row.id} className="editorial-card">
              <h3>{row.username}</h3>
              <p>
                {labels[row.role]} ·{" "}
                {permissionLabel(row.role, row.access_level)}
                {row.bound ? " · 已绑定班级身份" : ""}
              </p>
              {row.created_at && (
                <time dateTime={row.created_at}>{row.created_at}</time>
              )}
              {canManage(row) && (
                <div className="editorial-actions">
                  <Button variant="unstyled"
                    type="button"
                    disabled={action.busy || action.stale}
                    onClick={() =>
                      setEdit({ id: row.id, revision: row.revision })
                    }
                  >
                    改角色
                  </Button>
                  {!row.bound && (
                    <Button variant="unstyled"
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
                  className="editorial-form"
                  method="post"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const role = userRole.safeParse(
                      new FormData(event.currentTarget).get("role"),
                    );
                    if (!role.success || !editingRoles.includes(role.data))
                      return;
                    void action.run(async () => {
                      await write(
                        "/api/users/" + row.id + "/role",
                        "PUT",
                        { role: role.data },
                        edit.revision,
                      );
                      setEdit(null);
                    }, "角色已更新。");
                  }}
                >
                  <label>
                    新角色
                    <Select name="role" defaultValue={row.role}>
                      {editingRoles.map((role) => (
                        <option key={role} value={role}>
                          {labels[role]}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <Button variant="unstyled" type="submit" disabled={action.busy || action.stale}>
                    保存角色
                  </Button>
                </form>
              )}
            </li>
          ))}
          {!rows.length && <li>暂无账号。</li>}
        </ul>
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
      <Button variant="unstyled" type="button" onClick={() => { void query.refetch(); }}>刷新日志</Button>
      {!list ? <EditorQueryState query={query} label="日志" /> : (
        <ul className="editorial-list">
          {list.map((row) => (
            <li key={row.id} className="editorial-card">
              <h3>{labelsAction.get(row.action) ?? "未知操作"}</h3>
              <p>{row.username || "系统"} · {row.created_at || "未记录时间"}</p>
              {row.target_type && <p>{row.target_type}{row.target_id ? " #" + row.target_id : ""}</p>}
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
  const { write } = useEditor();
  const queryClient = useQueryClient();
  const data = queryData(query);
  const action = useAction();
  return (
    <section className="editorial-panel">
      <h2>系统配置</h2>
      {action.notice()}
      {!data ? <EditorQueryState query={query} label="系统配置" /> : (
        <>
          <dl className="editorial-controls">
            <div><dt>注册用户</dt><dd>{data.users}</dd></div>
            <div><dt>可访问史事</dt><dd>{data.records}</dd></div>
            <div><dt>素材总数</dt><dd>{data.materials}</dd></div>
          </dl>
          <h3>可用角色</h3><p>{data.roles.map((role) => labels[role]).join("、")}</p>
          <form className="editorial-form" key={data.configRevision} method="post" onSubmit={(event) => {
            event.preventDefault();
            const value = z.enum(LEGACY_GRADES).safeParse(new FormData(event.currentTarget).get("grade"));
            if (!value.success) return;
            void action.run(async () => {
              await write("/api/config", "PUT", { defaultGrade: value.data }, data.configRevision);
              void queryClient.invalidateQueries({ queryKey: ["archive-public-config"] });
            }, "首页默认学期已更新。");
          }}>
            <label>首页默认学期<Select name="grade" defaultValue={data.defaultGrade}>
              {LEGACY_GRADES.map((grade) => <option key={grade}>{grade}</option>)}
            </Select></label>
            <Button variant="unstyled" type="submit" disabled={action.busy || action.stale}>保存默认学期</Button>
            <Button variant="unstyled" type="button" disabled={action.busy} onClick={() => { void query.refetch().then(() => action.clearStale()); }}>重新读取配置</Button>
          </form>
        </>
      )}
    </section>
  );
}

export function SystemWorkspace({ mode }: { mode: "users" | "logs" | "config" }) {
  const { identity } = useEditor();
  const allowed =
    mode === "users"
      ? roleAtLeast(identity.role, "SupervisorGeneral")
      : isHighestCommitteeRole(identity.role);
  if (!allowed) return <p role="alert">当前角色无权访问此面板。</p>;
  return mode === "users" ? <UserWorkspace /> : mode === "logs" ? <LogsWorkspace /> : <ConfigWorkspace />;
}
