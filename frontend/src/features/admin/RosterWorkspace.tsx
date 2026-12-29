import { ApiError } from "@/api/client";
import { writeError } from "@/features/editorial/lifecycle";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { effectiveContentAccessLevel } from "@/session/committee-roles";
import { Select, Textarea } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";
import { AccessWorkspace } from "./AccessWorkspace";
import "./admin-directory-table.css";

import {
  EditorQueryState,
  integerId,
  personChoices,
  queryData,
  revision,
  roleAtLeast,
  shortText,
  useEditor,
  useEditorQuery,
} from "@/features/editorial/lifecycle";

const examNo = z.string().regex(/^04242515(?:0[1-9]|[1-5][0-9]|60)$/);
const metaSchema = z.object({
  revision,
  count: z.number().int().nonnegative(),
});
const entry = z
  .object({ examNo, legalName: z.string().trim().min(1).max(80) })
  .strict();
const importSchema = z
  .object({ entries: z.array(entry).min(1).max(60) })
  .strict()
  .refine(
    ({ entries }) =>
      new Set(entries.map((row) => row.examNo)).size === entries.length,
  );
const importResult = z.object({
  issuedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  revision: z.number().int().positive(),
});
const rosterSchema = z.array(
  z.object({
    exam_no: examNo,
    legal_name: z.string(),
    revision,
    username: shortText,
    bound_at: shortText,
    revoked_at: shortText,
    activation_attempts: z.number().int().nonnegative(),
    character_id: z.nullish(integerId),
    biography_id: z.nullish(integerId),
    biography_character_id: z.nullish(integerId),
    biography_revision: z.nullish(revision),
  }),
);
function form(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

class RosterReadbackFailure extends Error {}

function useOperation() {
  const { runPending } = useEditor();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  async function run(action: () => Promise<string>) {
    if (busyRef.current || conflict) return;
    busyRef.current = true;
    setBusy(true);
    setNotice("");
    try {
      setNotice(await runPending(action));
    } catch (error) {
      setNotice(
        error instanceof RosterReadbackFailure
          ? error.message
          : writeError(error),
      );
      if (
        !(error instanceof ApiError) ||
        error.status === 409 ||
        error.status >= 500
      )
        setConflict(true);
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
      if (await runPending(read)) {
        setConflict(false);
        setNotice("已重新读取，请核对后再提交。");
      } else setNotice("重新读取失败，暂不保存。");
    } catch {
      setNotice("重新读取失败，暂不保存。");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return {
    disabled: busy || conflict,
    busy,
    run,
    reload,
    notice,
    conflict,
    setNotice,
  };
}

function Roster() {
  const { identity, read, write, beginFormSave, commitFormSave } = useEditor();
  const canBind =
    roleAtLeast(identity.role, "SupervisorGeneral") &&
    effectiveContentAccessLevel(identity) >= 5;
  const rowsQuery = useEditorQuery(["roster"], "/api/roster", rosterSchema);
  const metaQuery = useEditorQuery(
    ["roster-meta"],
    "/api/roster/meta",
    metaSchema,
  );
  const peopleQuery = useEditorQuery(
    ["roster-characters"],
    "/api/characters",
    personChoices,
    canBind,
  );
  const rows = queryData(rowsQuery),
    meta = queryData(metaQuery),
    people = queryData(peopleQuery);
  const op = useOperation();
  // Digest and operation ID are memory-only; credentials, records or raw JSON are never retained for replay.
  const pending = useRef<{
    digest: string;
    key: string;
    revision: number;
  } | null>(null);
  const reload = () =>
    op.reload(async () => {
      const results = await Promise.all([
        rowsQuery.refetch(),
        metaQuery.refetch(),
        ...(canBind ? [peopleQuery.refetch()] : []),
      ]);
      return results.every((result) => result.isSuccess);
    });
  if (!rows) return <EditorQueryState query={rowsQuery} label="名册" />;
  if (!meta) return <EditorQueryState query={metaQuery} label="名册修订" />;
  if (canBind && !people)
    return <EditorQueryState query={peopleQuery} label="人物" />;
  const metaRevision = meta.revision;
  return (
    <>
      <section className="editorial-panel">
        <h2>名册与身份绑定</h2>
        <p>本人登录后输入准确姓名和完整考号，即可在账户页完成身份绑定。</p>
        <p role="status">{op.notice}</p>
        <Button
          variant="outline"
          className="admin-directory-table__toolbar"
          type="button"
          disabled={op.busy}
          onClick={() => {
            void reload();
          }}
        >
          重新读取名册
        </Button>
        {rows.length === 0 && <p>名册为空。</p>}
        <div
          className="access-workspace__scroll admin-directory-table"
          role="region"
          aria-label="班级名册表格"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">考号</th>
                <th scope="col">姓名</th>
                <th scope="col">绑定状态</th>
                <th scope="col">激活尝试次数</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.exam_no}>
                  <td className="admin-directory-table__numeric">
                    {row.exam_no}
                  </td>
                  <td>{row.legal_name}</td>
                  <td>
                    {row.revoked_at
                      ? "已撤销"
                      : row.bound_at
                        ? "已绑定" + (row.username ? " · " + row.username : "")
                        : "未绑定"}
                  </td>
                  <td className="admin-directory-table__numeric">
                    {row.activation_attempts}
                  </td>
                  <td>
                    <div className="admin-directory-table__actions">
                      {row.bound_at && canBind && (
                        <form
                          key={row.revision}
                          className="editorial-form admin-directory-table__form"
                          onSubmit={(event) => {
                            const element = event.currentTarget;
                            const value = form(event).get("character");
                            const characterId = value ? Number(value) : null;
                            if (
                              characterId !== null &&
                              !(people ?? []).some(
                                (p) =>
                                  p.id === characterId &&
                                  p.name === row.legal_name,
                              )
                            )
                              return;
                            if (
                              !window.confirm("确认已核对人物档案的真实归属？")
                            )
                              return;
                            const submitted = beginFormSave(element);
                            void op.run(async () => {
                              await write(
                                "/api/roster/" + row.exam_no + "/character",
                                "POST",
                                {
                                  characterId,
                                  biographyRevision:
                                    row.biography_revision ?? null,
                                },
                                row.revision,
                                true,
                              );
                              const result = await rowsQuery.refetch();
                              const actual = result.isSuccess
                                ? result.data.find(
                                    (item) => item.exam_no === row.exam_no,
                                  )
                                : undefined;
                              if (
                                !actual ||
                                actual.revision <= row.revision ||
                                (actual.character_id ?? null) !== characterId ||
                                (row.biography_id !== null &&
                                  row.biography_id !== undefined &&
                                  ((actual.biography_character_id ?? null) !==
                                    characterId ||
                                    (actual.biography_revision ?? 0) <=
                                      (row.biography_revision ?? 0)))
                              )
                                throw new RosterReadbackFailure(
                                  "写入已返回，人物归属尚未核对。请重新读取名册。",
                                );
                              commitFormSave(submitted);
                              await metaQuery.refetch();
                              return "人物归属已更新并核对。";
                            });
                          }}
                        >
                          <label>
                            核验人物
                            <Select
                              name="character"
                              disabled={op.busy}
                              defaultValue={row.character_id ?? ""}
                            >
                              <option value="">未关联</option>
                              {(people ?? [])
                                .filter((p) => p.name === row.legal_name)
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} · {p.id}
                                  </option>
                                ))}
                            </Select>
                          </label>
                          <Button
                            variant="outline"
                            size="sm"
                            type="submit"
                            disabled={op.disabled}
                          >
                            核验并保存
                          </Button>
                        </form>
                      )}
                      {row.bound_at && !canBind && (
                        <p>核验人物归属需要 Lv.5。</p>
                      )}
                      {row.biography_id &&
                        row.biography_character_id !== row.character_id && (
                          <p>列传人物归属待核对。</p>
                        )}
                      {row.bound_at && (
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          disabled={op.disabled}
                          onClick={() => {
                            if (!window.confirm("确认撤销此身份绑定？")) return;
                            void op.run(async () => {
                              await write(
                                "/api/roster/" + row.exam_no + "/revoke",
                                "POST",
                                {},
                                row.revision,
                              );
                              return "身份绑定已撤销。";
                            });
                          }}
                        >
                          撤销绑定
                        </Button>
                      )}
                      {!row.bound_at && !row.biography_id && (
                        <span className="admin-directory-table__muted">—</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="editorial-panel">
        <h2>批量导入 / 更新未绑定条目</h2>
        <form
          className="editorial-form"
          onSubmit={(event) => {
            const element = event.currentTarget;
            let input: unknown;
            try {
              input = JSON.parse(
                String(form(event).get("entries") || ""),
              ) as unknown;
            } catch {
              input = null;
            }
            const parsed = importSchema.safeParse(input);
            if (!parsed.success) {
              op.setNotice("请核对名册 JSON、考号格式和重复项。");
              return;
            }
            if (!window.confirm("确认导入已核对的名册条目？")) return;
            const submitted = beginFormSave(element);
            void op.run(async () => {
              const body = JSON.stringify(parsed.data);
              const digest = Array.from(
                new Uint8Array(
                  await crypto.subtle.digest(
                    "SHA-256",
                    new TextEncoder().encode(body),
                  ),
                ),
              ).join(".");
              if (pending.current && pending.current.digest !== digest)
                throw new RosterReadbackFailure(
                  "上次导入结果尚待核对，请使用相同提交内容及原操作凭据重试，避免重复写入。",
                );
              pending.current ??= {
                key: crypto.randomUUID(),
                digest,
                revision: metaRevision,
              };
              const attempt = pending.current;
              let result: z.infer<typeof importResult>;
              try {
                result = await read("/api/roster", importResult, {
                  method: "POST",
                  body,
                  headers: {
                    "Idempotency-Key": attempt.key,
                    "If-Match": '"' + attempt.revision + '"',
                  },
                });
              } catch (error) {
                if (
                  error instanceof ApiError &&
                  error.status < 500 &&
                  (error.status !== 409 || error.currentRevision !== undefined)
                )
                  pending.current = null;
                throw error;
              }
              const summary =
                "已更新 " +
                result.issuedCount +
                " 条，跳过 " +
                result.skippedCount +
                " 条。";
              const refreshed = await Promise.all([
                rowsQuery.refetch(),
                metaQuery.refetch(),
              ]);
              if (!refreshed.every((query) => query.isSuccess))
                throw new RosterReadbackFailure(
                  summary + "重新读取失败，请重新读取名册核对结果。",
                );
              const latest = refreshed[1];
              if (
                !latest?.isSuccess ||
                latest.data.revision < result.revision ||
                result.revision !== attempt.revision + 1 ||
                result.issuedCount + result.skippedCount !==
                  parsed.data.entries.length ||
                !refreshed[0]?.isSuccess ||
                parsed.data.entries.filter((entry) =>
                  refreshed[0]!.data?.some(
                    (row) =>
                      row.exam_no === entry.examNo &&
                      row.legal_name === entry.legalName,
                  ),
                ).length < result.issuedCount
              )
                throw new RosterReadbackFailure(
                  summary + "名册修订尚未核对，请重新读取。",
                );
              pending.current = null;
              if (commitFormSave(submitted)) element.reset();
              return summary;
            });
          }}
        >
          <label>
            名册 JSON（entries: [&#123;examNo, legalName&#125;]）
            <Textarea
              name="entries"
              disabled={op.busy}
              rows={6}
              autoComplete="off"
              spellCheck={false}
              required
            />
          </label>
          <Button variant="unstyled" type="submit" disabled={op.disabled}>
            导入名册
          </Button>
        </form>
      </section>
    </>
  );
}

export function RosterWorkspace({ mode }: { mode: "roster" | "access" }) {
  const { identity } = useEditor();
  if (!roleAtLeast(identity.role, "SupervisorGeneral"))
    return <p role="alert">没有管理名册或访问等级的权限。</p>;
  return mode === "roster" ? <Roster /> : <AccessWorkspace />;
}
