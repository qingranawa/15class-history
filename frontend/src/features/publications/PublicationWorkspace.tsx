import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { FormField, Input, Select, Checkbox } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/states";
import {
  EditorQueryState,
  useEditor,
  useEditorQuery,
} from "@/features/editorial/lifecycle";
import { PublicationEditor, publicationError } from "./PublicationEditor";
import { PublicationDetail } from "./PublicationDetail";
import {
  categoriesPath,
  categoryListSchema,
  displayDate,
  effects,
  hasAction,
  kindPath,
  kinds,
  publicationListSchema,
  publicationSchema,
  recordPath,
  statuses,
  visibilities,
  type PublicationCategory,
  type PublicationKind,
} from "./publication-admin-data";
import "@/features/admin/access-workspace.css";
import "@/features/admin/admin-directory-table.css";
import "./publication-admin.css";

const pageSize = 20;

function CategoryManager({
  kind,
  items,
  onClose,
}: {
  kind: PublicationKind;
  items: PublicationCategory[];
  onClose: () => void;
}) {
  const editor = useEditor();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<PublicationCategory | null>(null);
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [blocked, setBlocked] = useState(false);
  const changed =
    name !== (editing?.name ?? "") || active !== (editing?.active ?? true);
  const confirmation = () =>
    (!changed && !blocked) ||
    window.confirm("当前分类编辑尚未保存或结果待核对，确定放弃吗？");
  function changeName(next: string) {
    setName(next);
    if (next !== (editing?.name ?? "") || active !== (editing?.active ?? true))
      editor.markManualDirty();
    else editor.clearManualDirty();
  }
  function changeActive(next: boolean) {
    setActive(next);
    if (name !== (editing?.name ?? "") || next !== (editing?.active ?? true))
      editor.markManualDirty();
    else editor.clearManualDirty();
  }
  const pending = useRef<{
    token: ReturnType<typeof editor.beginFormSave>;
    id: string | null;
    revision: number;
    name: string;
    active: boolean;
    existing: string[];
  } | null>(null);
  async function verify() {
    const expected = pending.current;
    if (!expected) throw new Error("没有待核对的分类操作。");
    const readback = await editor.read(
      categoriesPath + "?kind=" + kind,
      categoryListSchema,
    );
    const actual = readback.items.filter(
      (item) =>
        item.kind === kind &&
        item.name === expected.name &&
        item.active === expected.active &&
        (expected.id
          ? item.id === expected.id && item.revision > expected.revision
          : !expected.existing.includes(item.id)),
    );
    if (actual.length !== 1)
      throw new Error("未确认本次分类保存，请继续核对；不会自动重复写入。");
    if (!editor.commitFormSave(expected.token))
      throw new Error("已核对提交时的分类，后续修改仍待保存。");
    editor.clearManualDirty();
    pending.current = null;
    setBlocked(false);
    setEditing(null);
    setName("");
    setActive(true);
    setNotice("分类已保存并核对。");
    editor.refreshQueries();
  }
  async function recheck() {
    if (busy) return;
    setBusy(true);
    try {
      await editor.runPending(verify);
    } catch (e) {
      setNotice(publicationError(e));
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (busy || !confirmation()) return;
    editor.clearManualDirty();
    onClose();
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || blocked || !name.trim()) return;
    if (editing && !editing.allowed_actions.includes("edit")) return;
    setBusy(true);
    setNotice("");
    try {
      editor.markManualDirty();
      pending.current = {
        token: editor.beginFormSave(event.currentTarget),
        id: editing?.id ?? null,
        revision: editing?.revision ?? 0,
        name: name.trim(),
        active,
        existing: items.map((item) => item.id),
      };
      await editor.runPending(async () => {
        await editor.write(
          editing
            ? categoriesPath + "/" + encodeURIComponent(editing.id)
            : categoriesPath,
          editing ? "PUT" : "POST",
          editing
            ? { name: name.trim(), active }
            : { kind, name: name.trim(), active },
          editing?.revision,
          true,
        );
        await verify();
      });
    } catch (e) {
      setBlocked(true);
      setNotice(publicationError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={kinds[kind] + "分类管理"}
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <div className="publication-form-section">
        <ul className="publication-history">
          {items
            .filter((c) => c.kind === kind)
            .map((c) => (
              <li key={c.id}>
                <strong>{c.name}</strong> · {c.active ? "启用" : "停用"} · 修订{" "}
                {c.revision}
                {c.allowed_actions.includes("edit") && (
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (blocked || !confirmation()) return;
                      editor.clearManualDirty();
                      setEditing(c);
                      setName(c.name);
                      setActive(c.active);
                      setNotice("");
                    }}
                  >
                    编辑分类
                  </Button>
                )}
              </li>
            ))}
        </ul>
        <form className="publication-form-section" onSubmit={save}>
          <h3>{editing ? "编辑分类" : "新增分类"}</h3>
          <FormField label="分类名称">
            <Input
              value={name}
              required
              maxLength={100}
              disabled={busy || blocked}
              onChange={(e) => changeName(e.currentTarget.value)}
            />
          </FormField>
          <label>
            <Checkbox
              checked={active}
              disabled={busy || blocked}
              onChange={(e) => changeActive(e.currentTarget.checked)}
            />{" "}
            启用分类
          </label>
          <div className="publication-actions">
            <Button type="submit" disabled={busy || blocked || !name.trim()}>
              {busy ? "保存中…" : "保存分类"}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (!confirmation()) return;
                  editor.clearManualDirty();
                  pending.current = null;
                  setBlocked(false);
                  setEditing(null);
                  setName("");
                  setActive(true);
                }}
              >
                取消编辑
              </Button>
            )}
          </div>
        </form>
        {blocked && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void recheck()}
          >
            重新核对分类
          </Button>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
    </Dialog>
  );
}

export function PublicationWorkspace({ kind }: { kind: PublicationKind }) {
  const editor = useEditor();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const initialStatus = search.get("status") ?? "";
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(
    Object.hasOwn(statuses, initialStatus) ? initialStatus : "",
  );
  const [effect, setEffect] = useState("");
  const [visibility, setVisibility] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<"list" | "detail" | "create" | "edit">(
    "list",
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const handledCreate = useRef<string | null>(null);
  const parameters = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize),
  });
  for (const [key, value] of Object.entries({
    q: query,
    status,
    effect_status: effect,
    visibility,
    category_id: category,
  }))
    if (value) parameters.set(key, value);
  const list = useEditorQuery(
    ["publication-list", kind],
    kindPath(kind) + "?" + parameters.toString(),
    publicationListSchema,
    true,
    0,
  );
  const listData = list.isSuccess ? list.data : undefined;
  const categories = useEditorQuery(
    ["publication-categories"],
    categoriesPath,
    categoryListSchema,
    !!listData,
    0,
  );
  const categoriesData = categories.isSuccess ? categories.data.items : [];
  const detail = useEditorQuery(
    ["publication-detail", kind, selected],
    recordPath(kind, selected ?? "none"),
    publicationSchema,
    selected !== null,
    0,
  );
  const row =
    detail.isSuccess && detail.data.id === selected ? detail.data : undefined;
  useEffect(() => {
    if (
      search.get("action") === "create" &&
      listData?.capabilities.create &&
      handledCreate.current !== location.key
    ) {
      handledCreate.current = location.key;
      setMode("create");
      setSelected(null);
    }
  }, [listData?.capabilities.create, location.key, location.search]);
  function back() {
    if (!editor.confirmDiscard()) return;
    setMode("list");
    setSelected(null);
    setNotice("");
    void list.refetch();
  }
  function saved(id: string) {
    setSelected(id);
    setMode("detail");
    setNotice("草稿已保存并核对，未执行正式发布。");
    void list.refetch();
  }
  function filter(setter: (value: string) => void, value: string) {
    setter(value);
    setPage(1);
  }
  function searchList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(q.trim());
    setPage(1);
  }
  const heading = kinds[kind] + "管理";
  if (mode === "create" && listData?.capabilities.create)
    return (
      <PublicationEditor
        kind={kind}
        categories={categoriesData}
        onClose={back}
        onSaved={saved}
      />
    );
  if (mode === "edit" && row && hasAction(row, "edit"))
    return (
      <PublicationEditor
        key={row.id}
        kind={kind}
        row={row}
        categories={categoriesData}
        onClose={back}
        onSaved={saved}
      />
    );
  if (mode === "detail" || mode === "edit") {
    return (
      <div className="access-workspace publication-workspace">
        {notice && <p role="status">{notice}</p>}
        {row ? (
          <PublicationDetail
            key={row.id}
            row={row}
            onBack={back}
            onEdit={() => {
              if (hasAction(row, "edit") && editor.confirmDiscard())
                setMode("edit");
            }}
            onRefresh={() => {
              void detail.refetch();
              void list.refetch();
            }}
          />
        ) : (
          <>
            <Button type="button" variant="outline" onClick={back}>
              返回列表
            </Button>
            <EditorQueryState query={detail} label={kinds[kind] + "详情"} />
          </>
        )}
      </div>
    );
  }
  return (
    <section
      className="access-workspace publication-workspace"
      aria-labelledby="publication-workspace-title"
    >
      <div className="access-workspace__heading publication-heading">
        <div>
          <h1 id="publication-workspace-title">{heading}</h1>
          <p>
            独立管理
            {kind === "document"
              ? "正式文件的审议、发布状态及效力。"
              : "委员会公告的草稿、审议与发布。"}{" "}
          </p>
        </div>
        {listData && (
          <div className="publication-actions">
            {listData.capabilities.manage_categories && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setCategoryOpen(true)}
              >
                分类管理
              </Button>
            )}
            {listData.capabilities.create && (
              <Button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setMode("create");
                  setNotice("");
                }}
              >
                新建草稿
              </Button>
            )}
          </div>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {listData && !listData.capabilities.publish_enabled && (
        <p className="publication-muted">
          正式发布授权尚未启用。可按当前账户权限管理草稿；审核或草稿完成不等于正式发布。
        </p>
      )}
      <nav
        className="publication-actions publication-queues"
        aria-label={heading + "工作队列"}
      >
        {[
          "",
          "draft",
          "pending_review",
          "approved",
          "scheduled",
          "published",
          "withdrawn",
          "archived",
        ].map((value) => (
          <Button
            key={value}
            type="button"
            size="sm"
            aria-pressed={status === value}
            variant={status === value ? "default" : "outline"}
            onClick={() => filter(setStatus, value)}
          >
            {value ? statuses[value as keyof typeof statuses] : "全部工作"}
          </Button>
        ))}
      </nav>
      <form
        className="publication-filter-form"
        aria-label={heading + "筛选"}
        onSubmit={searchList}
      >
        <FormField label="搜索">
          <Input
            type="search"
            value={q}
            placeholder="标题、文号或发文机构"
            onChange={(e) => setQ(e.currentTarget.value)}
          />
        </FormField>
        <FormField label="发布状态">
          <Select
            value={status}
            onChange={(e) => filter(setStatus, e.currentTarget.value)}
          >
            <option value="">全部状态</option>
            {Object.entries(statuses).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        {kind === "document" && (
          <FormField label="文件效力">
            <Select
              value={effect}
              onChange={(e) => filter(setEffect, e.currentTarget.value)}
            >
              <option value="">全部效力</option>
              {Object.entries(effects).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField label="访问范围">
          <Select
            value={visibility}
            onChange={(e) => filter(setVisibility, e.currentTarget.value)}
          >
            <option value="">全部范围</option>
            {Object.entries(visibilities).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="分类">
          <Select
            value={category}
            onChange={(e) => filter(setCategory, e.currentTarget.value)}
          >
            <option value="">全部分类</option>
            {categoriesData
              .filter((c) => c.kind === kind)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.active ? "" : "（停用）"}
                </option>
              ))}
          </Select>
        </FormField>
        <Button type="submit">搜索</Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setQ("");
            setQuery("");
            setStatus("");
            setEffect("");
            setVisibility("");
            setCategory("");
            setPage(1);
          }}
        >
          清除筛选
        </Button>
      </form>
      {categories.isError && (
        <p role="status">
          分类暂无法读取。
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void categories.refetch()}
          >
            重试分类
          </Button>
        </p>
      )}
      {!listData ? (
        <EditorQueryState query={list} label={heading} />
      ) : (
        <>
          {listData.items.length ? (
            <div
              className="access-workspace__scroll admin-directory-table"
              role="region"
              aria-label={heading + "列表"}
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">标题</th>
                    {kind === "document" && <th scope="col">文号</th>}
                    <th scope="col">分类及机构</th>
                    <th scope="col">发布状态</th>
                    {kind === "document" && <th scope="col">效力</th>}
                    <th scope="col">访问范围</th>
                    <th scope="col">发布日期</th>
                    <th scope="col">修订</th>
                    <th scope="col">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {listData.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.title}</strong>
                        {item.pinned && (
                          <small className="admin-directory-table__secondary">
                            置顶
                          </small>
                        )}
                        {item.important && <small>重要</small>}
                      </td>
                      {kind === "document" && <td>{item.number || "—"}</td>}
                      <td>
                        {item.category_name || "未分类"}
                        <small className="admin-directory-table__secondary">
                          {item.issuer}
                        </small>
                      </td>
                      <td>
                        <span className="publication-status">
                          {statuses[item.status]}
                        </span>
                      </td>
                      {kind === "document" && (
                        <td>{effects[item.effect_status]}</td>
                      )}
                      <td>{visibilities[item.visibility]}</td>
                      <td>
                        {displayDate(item.published_at || item.publish_at)}
                      </td>
                      <td>{item.revision}</td>
                      <td>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={"查看详情：" + item.title}
                          onClick={() => {
                            setSelected(item.id);
                            setNotice("");
                            setMode("detail");
                          }}
                        >
                          查看详情
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              variant="compact"
              title={"暂无符合条件的" + kinds[kind] + "。"}
            />
          )}
          <nav className="publication-pagination" aria-label={heading + "分页"}>
            <span role="status">
              共 {listData.total} 项 · 第 {listData.page} 页
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page <= 1 || list.isFetching}
              onClick={() => setPage((v) => Math.max(1, v - 1))}
            >
              上一页
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page * pageSize >= listData.total || list.isFetching}
              onClick={() => setPage((v) => v + 1)}
            >
              下一页
            </Button>
          </nav>
        </>
      )}
      {categoryOpen && listData?.capabilities.manage_categories && (
        <CategoryManager
          kind={kind}
          items={categoriesData}
          onClose={() => setCategoryOpen(false)}
        />
      )}
    </section>
  );
}
