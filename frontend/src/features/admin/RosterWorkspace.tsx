import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ApiError } from "@/api/client";
import { effectiveContentAccessLevel, recordManagementLevel } from "@/session/committee-roles";
import { Checkbox, Select, Textarea } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";

import {
  accessLevel, EditorialInputError, EditorQueryState, integerId, personChoices, queryData, revision,
  roleAtLeast, shortText, sourceChoices, useEditor, useEditorQuery, writeError,
} from "@/features/editorial/lifecycle";

const examNo = z.string().regex(/^04242515(?:0[1-9]|[1-5][0-9]|60)$/);
const metaSchema = z.object({ revision, count: z.number().int().nonnegative() });
const entry = z.object({ examNo, legalName: z.string().trim().min(1).max(80) }).strict();
const importSchema = z.object({ entries: z.array(entry).min(1).max(60) }).strict()
  .refine(({ entries }) => new Set(entries.map((row) => row.examNo)).size === entries.length);
const importResult = z.object({
  issuedCount: z.number().int().nonnegative(), skippedCount: z.number().int().nonnegative(),
});
const rosterSchema = z.array(z.object({
  exam_no: examNo, legal_name: z.string(), revision, username: shortText,
  bound_at: shortText, revoked_at: shortText, activation_attempts: z.number().int().nonnegative(),
  character_id: integerId.nullish(), biography_id: integerId.nullish(),
  biography_character_id: integerId.nullish(), biography_revision: revision.nullish(),
}));
const usersSchema = z.array(z.object({
  id: integerId, username: z.string(), role: z.string(), revision, access_level: accessLevel,
  roster_exam_no: shortText,
}));
const levels = [0, 1, 2, 3, 4, 5];
const recordLevels = [...levels, 6];
const accessRecordsSchema = z.array(sourceChoices.element.extend({ revision }));
function form(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

function useOperation() {
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  async function run(action: () => Promise<string>) {
    if (busyRef.current || conflict) return;
    busyRef.current = true;
    setBusy(true);
    setNotice("");
    try { setNotice(await action()); }
    catch (error) {
      setNotice(writeError(error));
      if (!(error instanceof ApiError) || error.status === 409 || error.status >= 500) setConflict(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function reload(read: () => Promise<boolean>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (await read()) { setConflict(false); setNotice("已重新读取，请核对后再提交。"); }
      else setNotice("重新读取失败，暂不保存。");
    } finally { busyRef.current = false; setBusy(false); }
  }
  return { disabled: busy || conflict, run, reload, notice, conflict, setNotice };
}

function Roster() {
  const { identity, read, write } = useEditor();
  const canBind =
    roleAtLeast(identity.role, "SupervisorGeneral") &&
    effectiveContentAccessLevel(identity) >= 5;
  const rowsQuery = useEditorQuery(["roster"], "/api/roster", rosterSchema);
  const metaQuery = useEditorQuery(["roster-meta"], "/api/roster/meta", metaSchema);
  const peopleQuery = useEditorQuery(["roster-characters"], "/api/characters", personChoices, canBind);
  const rows = queryData(rowsQuery), meta = queryData(metaQuery), people = queryData(peopleQuery);
  const op = useOperation();
  // Digest and operation ID are memory-only; credentials, records or raw JSON are never retained for replay.
  const pending = useRef<{ digest: string; key: string } | null>(null);
  const reload = () => op.reload(async () => {
    const results = await Promise.all([rowsQuery.refetch(), metaQuery.refetch(), ...(canBind ? [peopleQuery.refetch()] : [])]);
    return results.every((result) => result.isSuccess);
  });
  if (!rows) return <EditorQueryState query={rowsQuery} label="名册" />;
  if (!meta) return <EditorQueryState query={metaQuery} label="名册修订" />;
  if (canBind && !people) return <EditorQueryState query={peopleQuery} label="人物" />;
  const metaRevision = meta.revision;
  return (
    <>
      <section className="editorial-panel">
        <h2>名册与身份绑定</h2>
        <p>本人登录后输入准确姓名和完整考号，即可在账户页完成身份绑定。</p>
        <p role="status">{op.notice}</p>
        <Button variant="unstyled" type="button" onClick={() => { void reload(); }}>重新读取名册</Button>
        {rows.length === 0 && <p>名册为空。</p>}
        <ul className="editorial-list">
          {rows.map((row) => (
            <li className="editorial-card" key={row.exam_no}>
              <h3>{row.exam_no} · {row.legal_name}</h3>
              <p>{row.revoked_at ? "已撤销" : row.bound_at ? (row.username || "已绑定") : "未绑定"} · 激活尝试 {row.activation_attempts}</p>
              {row.bound_at && canBind && (
                <form key={row.revision} className="editorial-form" onSubmit={(event) => {
                  const value = form(event).get("character");
                  const characterId = value ? Number(value) : null;
                  if (characterId !== null && !(people ?? []).some((p) => p.id === characterId && p.name === row.legal_name)) return;
                  if (!window.confirm("确认已核对人物档案的真实归属？")) return;
                  void op.run(async () => {
                    await write("/api/roster/" + row.exam_no + "/character", "POST", {
                      characterId, biographyRevision: row.biography_revision ?? null,
                    }, row.revision);
                    return "人物归属已更新。";
                  });
                }}>
                  <label>核验人物<Select name="character" defaultValue={row.character_id ?? ""}>
                    <option value="">未关联</option>
                    {(people ?? []).filter((p) => p.name === row.legal_name).map((p) =>
                      <option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}
                  </Select></label>
                  <Button variant="unstyled" type="submit" disabled={op.disabled}>核验并保存</Button>
                </form>
              )}
              {row.bound_at && !canBind && <p>核验人物归属需要 Lv.5。</p>}
              {row.biography_id && row.biography_character_id !== row.character_id && <p>列传人物归属待核对。</p>}
              {row.bound_at && <Button variant="unstyled" type="button" disabled={op.disabled} onClick={() => {
                if (!window.confirm("确认撤销此身份绑定？")) return;
                void op.run(async () => {
                  await write("/api/roster/" + row.exam_no + "/revoke", "POST", {}, row.revision);
                  return "身份绑定已撤销。";
                });
              }}>撤销绑定</Button>}
            </li>
          ))}
        </ul>
      </section>
      <section className="editorial-panel">
        <h2>批量导入 / 更新未绑定条目</h2>
        <form className="editorial-form" onSubmit={(event) => {
          const element = event.currentTarget;
          let input: unknown;
          try { input = JSON.parse(String(form(event).get("entries") || "")) as unknown; } catch { input = null; }
          const parsed = importSchema.safeParse(input);
          if (!parsed.success) { op.setNotice("请核对名册 JSON、考号格式和重复项。"); return; }
          if (!window.confirm("确认导入已核对的名册条目？")) return;
          void op.run(async () => {
            const body = JSON.stringify(parsed.data);
            const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
              new TextEncoder().encode(metaRevision + "\n" + body)))).join(".");
            if (pending.current?.digest !== digest) pending.current = { key: crypto.randomUUID(), digest };
            const result = await read("/api/roster", importResult, {
              method: "POST", body,
              headers: { "Idempotency-Key": pending.current.key, "If-Match": '"' + metaRevision + '"' },
            });
            pending.current = null;
            element.reset();
            void rowsQuery.refetch(); void metaQuery.refetch();
            return (
              "已更新 " +
              result.issuedCount +
              " 条，跳过 " +
              result.skippedCount +
              " 条。"
            );
          });
        }}>
          <label>名册 JSON（entries: [&#123;examNo, legalName&#125;]）
            <Textarea name="entries" rows={6} autoComplete="off" spellCheck={false} required />
          </label>
          <Button variant="unstyled" type="submit" disabled={op.disabled}>
            导入名册
          </Button>
        </form>
      </section>
    </>
  );
}

function Access() {
  const { identity, read, write, clearDirty, refreshQueries } = useEditor();
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<number[]>([]);
  const usersQuery = useEditorQuery(["access-users"], "/api/users", usersSchema);
  const recordsQuery = useEditorQuery(["access-records"], "/api/records" + (filter === "all" ? "" : "?accessLevel=" + filter), accessRecordsSchema);
  const users = queryData(usersQuery), records = queryData(recordsQuery);
  const op = useOperation();
  if (!users) return <EditorQueryState query={usersQuery} label="账号权限" />;
  if (!records) return <EditorQueryState query={recordsQuery} label="史事等级" />;
  const maxAccessLevel = recordManagementLevel(identity);
  const visible = records.filter((row) => row.access_level <= maxAccessLevel);
  return (
    <section className="editorial-panel">
      <h2>访问等级</h2>
      <p>访问等级与管理角色分开校验，Lv.1 需完成名册身份认证。</p>
      <p role="status">{op.notice}</p>
      <Button variant="unstyled"
        type="button"
        onClick={() => {
          void op.reload(async () =>
            (
              await Promise.all([usersQuery.refetch(), recordsQuery.refetch()])
            ).every((result) => result.isSuccess),
          );
        }}
      >
        重新读取权限
      </Button>
      <ul className="editorial-list">
        {users.map((user) => {
          const choices = levels.filter(
            (level) =>
              (level !== 1 || !!user.roster_exam_no) &&
              (user.id !== identity.id || level <= user.access_level),
          );
          return (
            <li key={user.id} className="editorial-card">
              <h3>
                {user.username} · {user.role}
              </h3>
              <p>
                Lv.{user.access_level} ·{" "}
                {user.roster_exam_no ? "已认证" : "未认证"}
              </p>
              <form
                key={user.revision}
                className="editorial-form"
                onSubmit={(event) => {
                  const value = Number(form(event).get("level"));
                  if (
                    !choices.includes(value) ||
                    value === user.access_level ||
                    !window.confirm("确认调整此账户的访问等级？")
                  )
                    return;
                  void op.run(async () => {
                    await write(
                      "/api/users/" + user.id + "/access-level",
                      "PUT",
                      { accessLevel: value },
                      user.revision,
                    );
                    return "账号访问等级已更新。";
                  });
                }}
              >
                <label>
                  调整到
                  <Select name="level" defaultValue={user.access_level}>
                    {choices.map((level) => (
                      <option key={level} value={level}>
                        Lv.{level}
                      </option>
                    ))}
                  </Select>
                </label>
                <Button variant="unstyled" type="submit" disabled={op.disabled}>
                  保存等级
                </Button>
              </form>
            </li>
          );
        })}
      </ul>
      <h2>批量调整史事等级</h2>
      <label>
        等级筛选
        <Select
          value={filter}
          onChange={(event) => {
            setSelected([]);
            setFilter(event.currentTarget.value);
          }}
        >
          <option value="all">全部可访问</option>
          {recordLevels.map((level) => (
            <option key={level} value={level}>
              Lv.{level}
            </option>
          ))}
        </Select>
      </label>
      <Button variant="unstyled"
        type="button"
        onClick={() => setSelected(visible.map(({ id }) => id))}
      >
        全选当前结果
      </Button>
      <form
        className="editorial-form"
        onSubmit={(event) => {
          const value = Number(form(event).get("level"));
          const recordIds = visible
            .filter(({ id }) => selected.includes(id))
            .map(({ id }) => id);
          if (
            !recordIds.length ||
            recordIds.length > 250 ||
            !recordLevels.includes(value) ||
            value > maxAccessLevel ||
            !window.confirm("确认批量调整所选史事等级？")
          )
            return;
          void op.run(async () => {
            // 每条史事使用独立修订号和幂等键。遇到冲突时停止后续写入。
            let saved = 0;
            try {
              for (const id of recordIds) {
                const row = visible.find((item) => item.id === id)!;
                await write(`/api/records/${id}`, "PUT", { accessLevel: value }, row.revision, true);
                saved++;
              }
            } catch {
              refreshQueries();
              throw new EditorialInputError(`已确认保存 ${saved} 条，其余结果待核对。请重新读取后核对所选史事。`);
            }
            const refreshed = await read("/api/records", sourceChoices);
            const levelsNow = new Map(
              refreshed.map(({ id, access_level }) => [id, access_level]),
            );
            if (recordIds.some((id) => levelsNow.get(id) !== value)) {
              throw new Error("无法核实批量操作，请重新读取权限");
            }
            setSelected([]);
            clearDirty();
            refreshQueries();
            await recordsQuery.refetch();
            return "已重新读取，所选史事等级已更新。";
          });
        }}
      >
        {visible.map((row) => (
          <label key={row.id} className="editorial-check">
            <Checkbox
              checked={selected.includes(row.id)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelected((current) =>
                  checked
                    ? [...current, row.id]
                    : current.filter((id) => id !== row.id),
                );
              }}
            />{" "}
            {row.title} · Lv.{row.access_level}
          </label>
        ))}
        <label>
          调整到
          <Select name="level">
            {recordLevels
              .filter((level) => level <= maxAccessLevel)
              .map((level) => (
                <option value={level} key={level}>
                  Lv.{level}
                </option>
              ))}
          </Select>
        </label>
        <Button variant="unstyled" type="submit" disabled={op.disabled || !selected.length}>
          调整所选史事等级
        </Button>
      </form>
    </section>
  );
}

export function RosterWorkspace({ mode }: { mode: "roster" | "access" }) {
  const { identity } = useEditor();
  if (!roleAtLeast(identity.role, "SupervisorGeneral")) return <p role="alert">没有管理名册或访问等级的权限。</p>;
  return mode === "roster" ? <Roster /> : <Access />;
}
