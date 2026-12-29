import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Checkbox,
  FormField,
  Input,
  Select,
  Textarea,
} from "@/components/ui/controls";
import {
  EditorialComposer,
  EditorialComposerBody,
  type ComposerPane,
} from "@/features/editorial/EditorialComposer";
import { useEditor, writeError } from "@/features/editorial/lifecycle";
import { ApiError } from "@/api/client";
import { PublicationBody } from "./PublicationBody";
import {
  kindPath,
  recordPath,
  kinds,
  publicationSchema,
  relationKinds,
  relationTypes,
  visibilities,
  type Publication,
  type PublicationCategory,
  type PublicationKind,
  type PublicationRelation,
} from "./publication-admin-data";

export function publicationError(error: unknown) {
  if (error instanceof Error && !(error instanceof ApiError))
    return error.message;
  if (
    error instanceof ApiError &&
    error.status === 409 &&
    error.currentRevision === undefined
  )
    return error.message || "文号或状态冲突，请重新读取核对。";
  return writeError(error);
}
function localDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.valueOf())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}
export function toIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) throw new Error("日期时间格式无效。");
  return date.toISOString();
}
function initialDraft(row?: Publication) {
  return {
    title: row?.title ?? "",
    number: row?.number ?? "",
    summary: row?.summary ?? "",
    body: row?.body ?? "",
    category_id: row?.category_id ?? "",
    issuer: row?.issuer ?? "",
    signatory: row?.signatory ?? "",
    issue_date: row?.issue_date ?? "",
    effective_from: localDateTime(row?.effective_from),
    expires_at: localDateTime(row?.expires_at),
    visibility: row?.visibility ?? "committee",
    audience: row?.audience_user_ids.join(", ") ?? "",
    important: row?.important ?? false,
    pinned: row?.pinned ?? false,
    effect_applicable: row?.effect_applicable ?? true,
    relations:
      row?.relations.map((r) => ({
        kind: r.kind,
        target_id: r.target_id,
        label: r.label ?? "",
        relation_type: r.relation_type ?? "related",
      })) ?? [],
  };
}
type Draft = ReturnType<typeof initialDraft>;
function payload(kind: PublicationKind, draft: Draft) {
  if (
    !draft.title.trim() ||
    !draft.issuer.trim() ||
    !draft.summary.trim() ||
    !draft.body.trim()
  )
    throw new Error("标题、发文机构、摘要与正文不能为空。");
  const audience =
    draft.visibility === "explicit"
      ? [
          ...new Set(
            draft.audience
              .split(/[\s,，]+/)
              .filter(Boolean)
              .map(Number),
          ),
        ]
      : [];
  if (
    draft.visibility === "explicit" &&
    (!audience.length ||
      audience.length > 50 ||
      !audience.every((id) => Number.isSafeInteger(id) && id > 0))
  )
    throw new Error(
      "指定账户需要填写有效的已知账户编号；请勿填写姓名、考号或凭据。",
    );
  const relations: PublicationRelation[] = draft.relations.map((r) => {
    const target_id = r.target_id.trim();
    if (
      !target_id ||
      (["clause", "record"].includes(r.kind) &&
        !/^[1-9]\d*$/.test(target_id)) ||
      (r.kind === "announcement" && !/^ANN-[\w-]+$/.test(target_id)) ||
      (r.kind === "document" && !/^DOC-[\w-]+$/.test(target_id))
    )
      throw new Error(
        "关联编号无效：宪章条款与史事使用数字，公告与文件使用对应正式编号。",
      );
    return {
      kind: r.kind,
      target_id,
      relation_type: r.relation_type,
      ...(r.label.trim() ? { label: r.label.trim() } : {}),
    };
  });
  const effective_from =
    kind === "document" && draft.effect_applicable
      ? toIso(draft.effective_from)
      : null;
  const expires_at =
    kind === "document" && draft.effect_applicable
      ? toIso(draft.expires_at)
      : null;
  if (effective_from && expires_at && effective_from >= expires_at)
    throw new Error("失效时间须晚于生效时间。");
  return {
    title: draft.title.trim(),
    number: kind === "document" ? draft.number.trim() || null : null,
    summary: draft.summary.trim(),
    body: draft.body,
    category_id: draft.category_id || null,
    issuer: draft.issuer.trim(),
    signatory: draft.signatory.trim() || null,
    issue_date: draft.issue_date || null,
    effective_from,
    expires_at,
    effect_applicable: kind === "document" && draft.effect_applicable,
    visibility: draft.visibility,
    audience_user_ids: audience,
    important: draft.important,
    pinned: draft.pinned,
    relations,
  };
}

export function PublicationEditor({
  kind,
  row,
  categories,
  onClose,
  onSaved,
}: {
  kind: PublicationKind;
  row?: Publication;
  categories: PublicationCategory[];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const editor = useEditor();
  const [draft, setDraft] = useState(() => initialDraft(row));
  const [pane, setPane] = useState<ComposerPane>("edit");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    editor.markDirty();
    setDraft((previous) => ({ ...previous, [key]: value }));
  }
  function changeRelation(
    index: number,
    value: Partial<Draft["relations"][number]>,
  ) {
    set(
      "relations",
      draft.relations.map((r, i) => (i === index ? { ...r, ...value } : r)),
    );
  }
  const [blocked, setBlocked] = useState(false);
  const pending = useRef<{
    token: ReturnType<typeof editor.beginFormSave>;
    value: ReturnType<typeof payload>;
    receipt: Publication | null;
  } | null>(null);
  const lock = useRef(false);
  function matches(actual: Publication, expected: ReturnType<typeof payload>) {
    const { relations, audience_user_ids, body, signatory, ...fields } =
      expected;
    return (
      Object.entries(fields).every(
        ([key, value]) => actual[key as keyof Publication] === value,
      ) &&
      actual.body === body.trim() &&
      (actual.signatory || "") === (signatory || "") &&
      JSON.stringify(actual.audience_user_ids) ===
        JSON.stringify(audience_user_ids) &&
      JSON.stringify(
        actual.relations.map((r) => [
          r.kind,
          r.target_id,
          r.relation_type,
          r.label || "",
        ]),
      ) ===
        JSON.stringify(
          relations.map((r) => [
            r.kind,
            r.target_id,
            r.relation_type,
            r.label || "",
          ]),
        )
    );
  }
  async function verifyPending() {
    const current = pending.current;
    if (!current) throw new Error("没有待核对的草稿保存。");
    if (!current.receipt) {
      const receipt = await editor.writeResult(
        row ? recordPath(kind, row.id) : kindPath(kind),
        row ? "PUT" : "POST",
        current.value,
        row?.revision,
        true,
        publicationSchema,
      );
      current.receipt = receipt;
    }
    const receipt = current.receipt;
    if (
      receipt.kind !== kind ||
      !new RegExp(
        kind === "document" ? "^DOC-[0-9a-f-]{36}$" : "^ANN-[0-9a-f-]{36}$",
        "i",
      ).test(receipt.id) ||
      (row
        ? receipt.id !== row.id || receipt.revision <= row.revision
        : receipt.revision !== 1) ||
      !matches(receipt, current.value)
    )
      throw new Error(
        "服务器保存回执与提交内容不一致，请返回管理列表人工核对。",
      );
    const actual = await editor.read(
      recordPath(kind, receipt.id),
      publicationSchema,
    );
    if (
      actual.id !== receipt.id ||
      actual.revision !== receipt.revision ||
      actual.kind !== kind ||
      !matches(actual, current.value)
    )
      throw new Error("草稿读回尚未匹配本次修订，请核对最新记录。");
    if (!editor.commitFormSave(current.token))
      throw new Error("提交时的内容已核对，后续修改仍待处理。");
    pending.current = null;
    setBlocked(false);
    editor.clearManualDirty();
    editor.refreshQueries();
    onSaved(actual.id);
  }
  async function runSave() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await editor.runPending(verifyPending);
    } catch (e) {
      if (
        !pending.current?.receipt &&
        e instanceof ApiError &&
        e.status < 500 &&
        e.status !== 409
      ) {
        pending.current = null;
        setBlocked(false);
      } else setBlocked(true);
      setError(publicationError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || blocked) return;
    try {
      const value = payload(kind, draft);
      pending.current = {
        token: editor.beginFormSave(event.currentTarget),
        value,
        receipt: null,
      };
      await runSave();
    } catch (e) {
      setError(publicationError(e));
    }
  }
  const available = categories.filter(
    (c) => c.kind === kind && (c.active || c.id === draft.category_id),
  );
  return (
    <EditorialComposer
      title={
        row ? "编辑" + kinds[kind] + "草稿" : "新建" + kinds[kind] + "草稿"
      }
      onSubmit={save}
      disabled={busy || blocked}
      returnAction={
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            if (editor.confirmDiscard()) onClose();
          }}
        >
          返回列表
        </Button>
      }
      submitAction={
        blocked ? (
          <Button type="button" disabled={busy} onClick={() => void runSave()}>
            重新核对草稿
          </Button>
        ) : (
          <Button type="submit" disabled={busy}>
            {busy ? "正在保存…" : "保存草稿"}
          </Button>
        )
      }
      status={
        <>
          <p>
            保存草稿不等于正式发布或生效；审核、发布及效力变更由各自独立流程处理。
          </p>
          {error && <p role="alert">{error}</p>}
          {blocked && (
            <p>保持本次提交内容不变；已有回执时只读核对，不重复创建草稿。</p>
          )}
        </>
      }
    >
      <FormField label="标题">
        <Input
          required
          maxLength={160}
          value={draft.title}
          onChange={(e) => set("title", e.currentTarget.value)}
        />
      </FormField>
      <div className="publication-form-grid">
        {kind === "document" && (
          <FormField
            label="文件文号"
            hint="使用正式文号；非空文号由服务端检查唯一性。"
          >
            <Input
              maxLength={100}
              value={draft.number}
              onChange={(e) => set("number", e.currentTarget.value)}
            />
          </FormField>
        )}
        <FormField label="分类">
          <Select
            value={draft.category_id}
            onChange={(e) => set("category_id", e.currentTarget.value)}
          >
            <option value="">未分类</option>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {!c.active ? "（已停用）" : ""}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="发文机构">
          <Input
            required
            maxLength={160}
            value={draft.issuer}
            onChange={(e) => set("issuer", e.currentTarget.value)}
          />
        </FormField>
        <FormField label="签发者或职务">
          <Input
            maxLength={140}
            value={draft.signatory}
            onChange={(e) => set("signatory", e.currentTarget.value)}
          />
        </FormField>
        <FormField label="发文日期">
          <Input
            type="date"
            value={draft.issue_date}
            onChange={(e) => set("issue_date", e.currentTarget.value)}
          />
        </FormField>
        <FormField label="访问范围">
          <Select
            value={draft.visibility}
            onChange={(e) =>
              set("visibility", e.currentTarget.value as Draft["visibility"])
            }
          >
            {Object.entries(visibilities).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        {kind === "document" && (
          <>
            <label>
              <Checkbox
                checked={draft.effect_applicable}
                onChange={(e) =>
                  set("effect_applicable", e.currentTarget.checked)
                }
              />{" "}
              文件具有独立规范效力
            </label>
            {draft.effect_applicable && (
              <>
                <FormField label="计划生效时间">
                  <Input
                    type="datetime-local"
                    value={draft.effective_from}
                    onChange={(e) =>
                      set("effective_from", e.currentTarget.value)
                    }
                  />
                </FormField>
                <FormField label="计划失效时间">
                  <Input
                    type="datetime-local"
                    value={draft.expires_at}
                    onChange={(e) => set("expires_at", e.currentTarget.value)}
                  />
                </FormField>
              </>
            )}
          </>
        )}
      </div>
      {draft.visibility === "explicit" && (
        <FormField
          label="指定账户编号"
          hint="逗号分隔已知站内账户ID，由服务端核验；不涉及名册、姓名或其他资料。"
        >
          <Input
            value={draft.audience}
            onChange={(e) => set("audience", e.currentTarget.value)}
            required
          />
        </FormField>
      )}
      <div className="publication-actions">
        <label>
          <Checkbox
            checked={draft.important}
            onChange={(e) => set("important", e.currentTarget.checked)}
          />{" "}
          标记重要
        </label>
        <label>
          <Checkbox
            checked={draft.pinned}
            onChange={(e) => set("pinned", e.currentTarget.checked)}
          />{" "}
          发布后置顶
        </label>
      </div>
      <FormField label="摘要">
        <Textarea
          required
          value={draft.summary}
          rows={3}
          maxLength={800}
          onChange={(e) => set("summary", e.currentTarget.value)}
        />
      </FormField>
      <EditorialComposerBody
        pane={pane}
        onPaneChange={setPane}
        preview={
          draft.body ? (
            <PublicationBody value={draft.body} />
          ) : (
            <p>暂无正文。</p>
          )
        }
        tools={<span>{Array.from(draft.body).length} 字</span>}
      >
        <FormField
          label="正文（Markdown）"
          hint="仅安全站内链接；禁止原始HTML、外链及远程图片。"
        >
          <Textarea
            required
            maxLength={40000}
            value={draft.body}
            rows={12}
            onChange={(e) => set("body", e.currentTarget.value)}
            placeholder="在此编辑公告或文件正文……"
          />
        </FormField>
      </EditorialComposerBody>
      <section
        className="publication-form-section"
        aria-labelledby="publication-relations-title"
      >
        <div className="publication-heading">
          <h3 id="publication-relations-title">关联宪章、史事及其他文件</h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              set("relations", [
                ...draft.relations,
                {
                  kind: "record",
                  target_id: "",
                  label: "",
                  relation_type: "related",
                },
              ])
            }
          >
            添加关联
          </Button>
        </div>
        {draft.relations.map((r, i) => (
          <div className="publication-form-grid publication-relation" key={i}>
            <FormField label={"关联类型 " + (i + 1)}>
              <Select
                value={r.kind}
                onChange={(e) =>
                  changeRelation(i, {
                    kind: e.currentTarget.value as PublicationRelation["kind"],
                    target_id: "",
                  })
                }
              >
                {Object.entries(relationKinds).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={"关系性质 " + (i + 1)}>
              <Select
                value={r.relation_type}
                onChange={(e) =>
                  changeRelation(i, {
                    relation_type: e.currentTarget
                      .value as keyof typeof relationTypes,
                  })
                }
              >
                {Object.entries(relationTypes).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={"关联编号 " + (i + 1)}>
              <Input
                value={r.target_id}
                onChange={(e) =>
                  changeRelation(i, { target_id: e.currentTarget.value })
                }
                required
              />
            </FormField>
            <FormField label={"关联说明 " + (i + 1)}>
              <Input
                value={r.label}
                onChange={(e) =>
                  changeRelation(i, { label: e.currentTarget.value })
                }
              />
            </FormField>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                set(
                  "relations",
                  draft.relations.filter((_, index) => index !== i),
                )
              }
            >
              移除关联
            </Button>
          </div>
        ))}
        {!draft.relations.length && <p>尚未关联其他材料。</p>}
      </section>
      <p className="publication-muted">
        附件在草稿保存后，通过详情中的附件管理上传。正式文件正文不得在已发布状态直接改写。
      </p>
    </EditorialComposer>
  );
}
