import { SearchToolbar } from "@/components/ui/search-toolbar";
import { ApiError } from "@/api/client";
import { writeError } from "@/features/editorial/lifecycle";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { effectiveContentAccessLevel } from "@/session/committee-roles";
import { Input, Select, Textarea } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";
import { AccessWorkspace } from "./AccessWorkspace";
import {
  appendRosterEntry,
  previewRoster,
  rosterTemplate,
} from "./roster-import";
import "./admin-directory-table.css";
import "./roster-workflow.css";
import "./people-mobile-table.css";

import {
  EditorQueryState,
  integerId,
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
const rosterPersonChoices = z.array(
  z.object({
    id: integerId,
    name: z.string(),
    nicknames: z.array(z.string()).optional(),
    gender: shortText,
    traits: shortText,
  }),
);
const personLabel = (p: z.infer<typeof rosterPersonChoices>[number]) =>
  [p.name, (p.nicknames ?? []).join("、"), p.gender, p.traits]
    .filter(Boolean)
    .join(" · ");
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
      } else {
        setConflict(true);
        setNotice("重新读取失败，暂不保存。");
      }
    } catch {
      setConflict(true);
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
  const {
    identity,
    read,
    write,
    beginFormSave,
    commitFormSave,
    isFormDirty,
    runPending,
  } = useEditor();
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
    rosterPersonChoices,
    canBind,
  );
  const rows = queryData(rowsQuery),
    meta = queryData(metaQuery),
    people = queryData(peopleQuery);
  const op = useOperation();
  const staleRead =
    rowsQuery.isError || metaQuery.isError || (canBind && peopleQuery.isError);
  const [search, setSearch] = useState("");
  const [binding, setBinding] = useState("");
  const [entriesText, setEntriesText] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const importHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const viewChanged = useRef(false);
  const focusIndividual = useRef(false);
  const [individualExam, setIndividualExam] = useState("");
  const [individualName, setIndividualName] = useState("");
  const [fileError, setFileError] = useState("");
  const [fileReading, setFileReading] = useState(false);
  const draftField = useRef<HTMLTextAreaElement>(null);
  const individualField = useRef<HTMLInputElement>(null);
  const bindingForms = useRef(new Map<string, HTMLFormElement>());
  const hasImportDraft = Boolean(
    entriesText.trim() || individualExam.trim() || individualName.trim(),
  );
  // Keep both forms mounted while switching workbench views. The shared dirty
  // registry retains each form's baseline; leaving the entire module still
  // requires the ordinary discard confirmation.
  useLayoutEffect(() => {
    if (!viewChanged.current) return;
    viewChanged.current = false;
    if (importOpen && focusIndividual.current) {
      focusIndividual.current = false;
      individualField.current?.focus();
    } else {
      (importOpen ? importHeading.current : listHeading.current)?.focus();
    }
  }, [importOpen]);
  function switchView(open: boolean) {
    if (op.busy || fileReading) return;
    viewChanged.current = true;
    setImportOpen(open);
  }
  const preview = previewRoster(entriesText);
  const validPreview =
    !preview.error &&
    preview.rows.length > 0 &&
    preview.rows.every((row) => !row.error);
  const visibleRows = rows?.filter((row) => {
    const bindingForm = bindingForms.current.get(row.exam_no);
    if (bindingForm && isFormDirty(bindingForm)) return true;
    const state = row.revoked_at
      ? "revoked"
      : row.bound_at
        ? "bound"
        : "unbound";
    const term = search.trim().toLocaleLowerCase();
    return (
      (!binding || binding === state) &&
      (!term ||
        [row.exam_no, row.legal_name, row.username ?? ""].some((value) =>
          value.toLocaleLowerCase().includes(term),
        ))
    );
  });
  function setDraft(value: string) {
    const field = draftField.current;
    // Register the exact form snapshot before applying programmatic spreadsheet input.
    if (field && field.form) {
      field.focus();
      field.value = value;
      field.dispatchEvent(new Event("form-draft-change", { bubbles: true }));
    }
    setEntriesText(value);
  }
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
      <section
        className="editorial-panel roster-working-view"
        hidden={importOpen}
      >
        <header className="admin-workspace-heading">
          <h2 ref={listHeading} tabIndex={-1}>
            名册与身份绑定
          </h2>
          <p>本人登录后输入准确姓名和完整考号，即可在账户页完成身份绑定。</p>
        </header>
        {!importOpen && <p role="status">{op.notice}</p>}

        <p>
          共 {rows.length} 人 · 已绑定{" "}
          {rows.filter((row) => row.bound_at && !row.revoked_at).length} 人 ·
          未绑定 {rows.filter((row) => !row.bound_at && !row.revoked_at).length}{" "}
          人 · 已撤销 {rows.filter((row) => row.revoked_at).length} 人
        </p>
        <p className="admin-directory-table__muted">
          正在编辑的名册条目不会被筛选隐藏。
        </p>
        <SearchToolbar
          title="名册"
          fields={{
            search: {
              label: "搜索名册",
              value: search,
              placeholder: "搜索考号、姓名或账号",
            },
            binding: {
              label: "筛选绑定状态",
              value: binding,
              options: [
                ["", "全部绑定状态"],
                ["bound", "已绑定"],
                ["unbound", "未绑定"],
                ["revoked", "已撤销"],
              ],
            },
          }}
          count={visibleRows?.length}
          onApply={(next) => {
            setSearch(next.search);
            setBinding(next.binding);
          }}
          actions={
            <>
              <Button
                type="button"
                size="sm"
                disabled={op.busy || fileReading}
                onClick={() => switchView(true)}
              >
                {hasImportDraft ? "继续导入草稿" : "批量导入 / 更新"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={op.busy}
                onClick={() => {
                  void reload();
                }}
              >
                重新读取名册
              </Button>
            </>
          }
        />
        {visibleRows?.length === 0 && <p>没有匹配的名册条目。</p>}
        <div
          className="access-workspace__scroll admin-directory-table people-mobile-table roster-mobile-table"
          role="region"
          aria-label="班级名册表格"
          tabIndex={0}
        >
          <table role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">
                  考号
                </th>
                <th role="columnheader" scope="col">
                  姓名
                </th>
                <th role="columnheader" scope="col">
                  绑定状态
                </th>
                <th role="columnheader" scope="col">
                  激活尝试次数
                </th>
                <th role="columnheader" scope="col">
                  操作
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {visibleRows?.map((row) => (
                <tr key={row.exam_no} role="row">
                  <td
                    role="cell"
                    data-label="考号"
                    className="admin-directory-table__numeric"
                  >
                    {row.exam_no}
                  </td>
                  <td role="cell" data-label="姓名">
                    {row.legal_name}
                  </td>
                  <td role="cell" data-label="绑定状态">
                    {row.revoked_at
                      ? "已撤销"
                      : row.bound_at
                        ? "已绑定" + (row.username ? " · " + row.username : "")
                        : "未绑定"}
                  </td>
                  <td
                    role="cell"
                    data-label="激活尝试次数"
                    className="admin-directory-table__numeric"
                  >
                    {row.activation_attempts}
                  </td>
                  <td role="cell" className="people-mobile-table__operations">
                    <div className="admin-directory-table__actions">
                      {row.bound_at && canBind && (
                        <form
                          key={row.revision}
                          ref={(node) => {
                            if (node)
                              bindingForms.current.set(row.exam_no, node);
                            else bindingForms.current.delete(row.exam_no);
                          }}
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
                                  p.name === row.legal_name &&
                                  ((people ?? []).filter(
                                    (other) =>
                                      other.name === row.legal_name &&
                                      personLabel(other) === personLabel(p),
                                  ).length === 1 ||
                                    p.id === row.character_id),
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
                                  <option
                                    key={p.id}
                                    value={p.id}
                                    disabled={
                                      p.id !== row.character_id &&
                                      (people ?? []).filter(
                                        (other) =>
                                          other.name === row.legal_name &&
                                          personLabel(other) === personLabel(p),
                                      ).length > 1
                                    }
                                  >
                                    {personLabel(p)}
                                    {p.id === row.character_id
                                      ? "（当前关联）"
                                      : ""}
                                  </option>
                                ))}
                            </Select>
                          </label>
                          {(people ?? []).some(
                            (p) =>
                              p.name === row.legal_name &&
                              (people ?? []).filter(
                                (other) =>
                                  other.name === row.legal_name &&
                                  personLabel(other) === personLabel(p),
                              ).length > 1,
                          ) && (
                            <p>同名档案无法区分，请先至相关人物核对资料。</p>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            type="submit"
                            disabled={op.disabled || staleRead}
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
                          disabled={op.disabled || staleRead}
                          onClick={() => {
                            if (
                              !window.confirm(
                                "确认撤销此身份绑定？该账号将失去班级身份及相应访问权限；人物归属关系也会解除。",
                              )
                            )
                              return;
                            void op.run(async () => {
                              await write(
                                "/api/roster/" + row.exam_no + "/revoke",
                                "POST",
                                {},
                                row.revision,
                                true,
                              );
                              const refreshed = await rowsQuery.refetch();
                              const actual = refreshed.isSuccess
                                ? refreshed.data.find(
                                    (item) => item.exam_no === row.exam_no,
                                  )
                                : undefined;
                              if (
                                !actual ||
                                actual.revision <= row.revision ||
                                actual.bound_at ||
                                !actual.revoked_at
                              )
                                throw new RosterReadbackFailure(
                                  "写入已返回，撤销身份绑定尚未核对。请重新读取名册。",
                                );
                              await metaQuery.refetch();
                              return "身份绑定已撤销。";
                            });
                          }}
                        >
                          撤销绑定
                        </Button>
                      )}
                      {!row.bound_at && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={op.busy || fileReading || !!pending.current}
                          onClick={() => {
                            if (
                              (individualExam.trim() ||
                                individualName.trim()) &&
                              !window.confirm("替换尚未加入预览的单条资料？")
                            )
                              return;
                            setIndividualExam(row.exam_no);
                            setIndividualName(row.legal_name);
                            const field = individualField.current;
                            // The hidden, mounted form already owns the baseline.
                            field?.dispatchEvent(
                              new Event("form-draft-change", { bubbles: true }),
                            );
                            focusIndividual.current = true;
                            switchView(true);
                          }}
                        >
                          编辑未绑定名册
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section
        className="editorial-panel roster-working-view"
        hidden={!importOpen}
      >
        <div className="roster-import-header admin-workspace-heading">
          <h2 ref={importHeading} tabIndex={-1}>
            批量导入 / 更新未绑定条目
          </h2>
          <div className="roster-template-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={op.busy || fileReading}
              onClick={() => switchView(false)}
            >
              返回名册
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={op.busy || fileReading}
              onClick={() => void reload()}
            >
              重新读取名册
            </Button>
          </div>
        </div>
        {hasImportDraft && (
          <p>返回名册不会丢弃本页导入草稿；离开管理模块仍需确认未保存内容。</p>
        )}
        {importOpen && <p role="status">{op.notice}</p>}
        <form
          className="editorial-form"
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            const element = event.currentTarget;
            const parsed = importSchema.safeParse({
              entries: preview.rows.map(({ examNo, legalName }) => ({
                examNo,
                legalName,
              })),
            });
            if (
              !validPreview ||
              !parsed.success ||
              individualExam.trim() ||
              individualName.trim() ||
              !!fileError ||
              fileReading ||
              staleRead
            ) {
              op.setNotice("请先修正预览中的错误。");
              return;
            }
            if (
              !window.confirm(
                "确认导入已核对的名册条目？仅未绑定条目可更新，已绑定条目将跳过。",
              )
            )
              return;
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
              if (commitFormSave(submitted)) {
                element.reset();
                setEntriesText("");
              }
              return summary;
            });
          }}
        >
          <p>
            支持 Excel（.xlsx）、UTF-8 CSV 和直接粘贴 Excel
            两列表格。更新未绑定条目将重置激活有效期及尝试次数。请先核对预览，预览阶段仅在本页内存处理，确认后才提交名册。
          </p>
          <div className="roster-template-actions">
            <Button asChild variant="outline">
              <a
                href={
                  "data:text/csv;charset=utf-8," +
                  encodeURIComponent("\uFEFF" + rosterTemplate)
                }
                download="roster-template.csv"
              >
                下载空白名册模板（CSV）
              </a>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={op.busy}
              onClick={async () => {
                try {
                  const { rosterWorkbookTemplate } =
                    await import("./spreadsheet-codec");
                  const url = URL.createObjectURL(
                    new Blob([rosterWorkbookTemplate()], {
                      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    }),
                  );
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "roster-template.xlsx";
                  document.body.append(link);
                  link.click();
                  link.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch {
                  setFileError("无法生成 Excel 模板，请重试。");
                }
              }}
            >
              下载空白名册模板（Excel）
            </Button>
          </div>
          <label>
            导入表格文件
            <Input
              type="file"
              accept=".xlsx,.csv,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/tab-separated-values"
              disabled={op.busy || fileReading || !!pending.current}
              onChange={async (event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (!file) return;
                if (
                  !/\.(xlsx|csv|tsv)$/i.test(file.name) ||
                  file.size > (/\.xlsx$/i.test(file.name) ? 512 * 1024 : 65536)
                ) {
                  setFileError(
                    "请选择不超过 512 KB 的 Excel 文件或 64 KB 的 CSV/TSV 文件。",
                  );
                  return;
                }
                if (
                  entriesText.trim() &&
                  !window.confirm("替换当前未提交的导入预览？")
                )
                  return;
                setFileError("");
                setFileReading(true);
                try {
                  const text = await runPending(async () => {
                    const bytes = await file.arrayBuffer();
                    return /\.xlsx$/i.test(file.name)
                      ? await (
                          await import("./spreadsheet-codec")
                        ).readRosterWorkbook(bytes)
                      : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
                  });
                  setDraft(text);
                  setFileError("");
                } catch {
                  setFileError(
                    "无法读取文件。请使用单工作表 Excel 模板或另存为 UTF-8 CSV；不接受宏、公式、外部链接。",
                  );
                } finally {
                  setFileReading(false);
                }
              }}
            />
          </label>
          {fileError && (
            <div>
              <p role="alert">{fileError}</p>
              {entriesText.trim() && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setFileError("")}
                >
                  继续使用原预览
                </Button>
              )}
            </div>
          )}
          <div className="roster-single-entry">
            <label>
              单条考号
              <Input
                ref={individualField}
                name="individualExam"
                aria-label="单条考号"
                placeholder="考号"
                value={individualExam}
                disabled={op.busy || fileReading || !!pending.current}
                onChange={(event) => setIndividualExam(event.target.value)}
              />
            </label>
            <label>
              单条姓名
              <Input
                name="individualName"
                aria-label="单条姓名"
                placeholder="姓名"
                value={individualName}
                disabled={op.busy || fileReading || !!pending.current}
                onChange={(event) => setIndividualName(event.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={
                op.busy ||
                fileReading ||
                !!pending.current ||
                !individualExam.trim() ||
                !individualName.trim()
              }
              onClick={() => {
                setDraft(
                  appendRosterEntry(entriesText, {
                    examNo: individualExam,
                    legalName: individualName,
                  }),
                );
                setIndividualExam("");
                setIndividualName("");
                setFileError("");
              }}
            >
              加入导入预览
            </Button>
          </div>
          <label>
            名册表格文本（考号、姓名）
            <Textarea
              ref={draftField}
              name="entries"
              value={entriesText}
              onChange={(event) => {
                setEntriesText(event.target.value);
                setFileError("");
              }}
              disabled={op.busy || fileReading}
              readOnly={!!pending.current}
              rows={5}
              autoComplete="off"
              spellCheck={false}
              placeholder="考号,姓名"
            />
          </label>
          {preview.error && <p role="alert">{preview.error}</p>}
          {!!preview.rows.length && (
            <div
              className="access-workspace__scroll admin-directory-table roster-preview"
              role="region"
              aria-label="名册导入预览"
              tabIndex={0}
            >
              <p role="status">
                预览 {preview.rows.length} 条 · 错误{" "}
                {preview.rows.filter((row) => row.error).length} 条
              </p>
              <table>
                <thead>
                  <tr>
                    <th scope="col">行号</th>
                    <th scope="col">考号</th>
                    <th scope="col">姓名</th>
                    <th scope="col">计划</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => {
                    const current = rows.find(
                      (item) => item.exam_no === row.examNo,
                    );
                    return (
                      <tr key={row.line}>
                        <td>{row.line}</td>
                        <td>{row.examNo}</td>
                        <td>{row.legalName}</td>
                        <td>
                          {row.error
                            ? "错误：" + row.error
                            : current?.bound_at
                              ? "已绑定，跳过"
                              : current
                                ? "更新未绑定记录"
                                : "新增"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Button
            type="submit"
            disabled={
              op.disabled ||
              staleRead ||
              fileReading ||
              !validPreview ||
              !!fileError ||
              !!individualExam.trim() ||
              !!individualName.trim()
            }
          >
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
