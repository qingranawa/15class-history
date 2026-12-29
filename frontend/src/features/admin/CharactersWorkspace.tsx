import { SearchToolbar } from "@/components/ui/search-toolbar";
import { useState } from "react";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { Ellipsis } from "lucide-react";
import "./characters-admin.css";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/states";
import {
  EditorProvider,
  EditorialInputError,
  EditorQueryState,
  integerId,
  queryData,
  revision,
  roleAtLeast,
  shortText,
  useEditor,
  useEditorQuery,
  writeError,
} from "@/features/editorial/lifecycle";
import { formValue, SafeForm } from "@/features/editorial/SectionForms";
import { useSession } from "@/session/session-context";
import { effectiveContentAccessLevel } from "@/session/committee-roles";

import { Input, Select, Textarea } from "@/components/ui/controls";

const characters = z.array(
  z.object({
    id: integerId,
    revision,
    name: z.string().check(z.minLength(1)),
    nicknames: z.array(z.string()),
    gender: shortText,
    firstAge: z.nullish(z.union([z.string(), z.number()])),
    first_age: z.nullish(z.union([z.string(), z.number()])),
    traits: shortText,
    description: shortText,
    desc: shortText,
  }),
);
type Character = z.infer<typeof characters>[number];

function firstAge(row: Character | undefined) {
  return row?.firstAge ?? row?.first_age ?? "";
}

function PersonEditor({
  row,
  onSaved,
  reload,
}: {
  row?: Character;
  onSaved: () => void;
  reload: () => void | Promise<boolean>;
}) {
  const { identity, write, clearDirty } = useEditor();
  const rename = !row || effectiveContentAccessLevel(identity) >= 5;
  return (
    <SafeForm
      key={row ? `${row.id}:${row.revision}` : "new-person"}
      label={row ? "保存人物" : "添加人物"}
      after={() => {
        clearDirty();
        onSaved();
      }}
      reload={reload}
      save={async (data) => {
        const name = rename ? formValue(data, "name").trim() : row?.name;
        if (!name) throw new EditorialInputError("姓名为必填项。");
        const details = {
          name,
          nicknames: formValue(data, "nicknames")
            .split(/[,，、]/)
            .map((value) => value.trim())
            .filter(Boolean),
          gender: formValue(data, "gender"),
          firstAge: formValue(data, "firstAge").trim(),
          traits: formValue(data, "traits"),
          desc: formValue(data, "desc"),
        };
        await write(
          row ? `/api/characters/${row.id}` : "/api/characters",
          row ? "PUT" : "POST",
          details,
          row?.revision,
        );
      }}
    >
      <label>
        姓名{rename ? "" : "（修改需要 Lv.5）"}
        <Input
          name="name"
          readOnly={!rename}
          defaultValue={row?.name ?? ""}
          required
        />
      </label>
      <label>
        别号（逗号分隔）
        <Input
          name="nicknames"
          defaultValue={row?.nicknames.join("，") ?? ""}
        />
      </label>
      <label>
        性别
        <Select name="gender" defaultValue={row?.gender ?? ""}>
          <option value="">不详</option>
          <option value="男">男</option>
          <option value="女">女</option>
          {row?.gender && !["男", "女"].includes(row.gender) && (
            <option value={row.gender}>{row.gender}</option>
          )}
        </Select>
      </label>
      <label>
        初龄
        <Input name="firstAge" defaultValue={firstAge(row)} />
      </label>
      <label>
        特征
        <Input name="traits" defaultValue={row?.traits ?? ""} />
      </label>
      <label>
        描述
        <Textarea
          name="desc"
          rows={6}
          defaultValue={row?.desc ?? row?.description ?? ""}
        />
      </label>
    </SafeForm>
  );
}

function CharacterDetail({ row }: { row: Character }) {
  return (
    <section className="editorial-card">
      <h3>{row.name}</h3>
      <p>{row.nicknames.join(" · ")}</p>
      <p>
        性别：{row.gender || "不详"} · 初龄：{firstAge(row) || "不详"}
      </p>
      {row.traits && <p>特征：{row.traits}</p>}
      {(row.desc || row.description) && (
        <p className="editorial-prose">{row.desc || row.description}</p>
      )}
    </section>
  );
}

export function CharactersWorkspace({
  initialCreate = false,
}: {
  initialCreate?: boolean;
}) {
  const { identity, write, confirmDiscard, clearDirty } = useEditor();
  const allowed = roleAtLeast(identity.role, "SupervisorGeneral");
  const query = useEditorQuery(
    ["admin-characters"],
    "/api/characters",
    characters,
    allowed,
  );
  const rows = queryData(query);
  const [editor, setEditor] = useState<
    { mode: "new" } | { mode: "edit" | "view"; id: number } | null
  >(initialCreate ? { mode: "new" } : null);
  const [pending, setPending] = useState(false);
  const [search, setSearch] = useState("");
  const visible = rows?.filter(
    (row) =>
      !search.trim() ||
      [
        row.name,
        ...row.nicknames,
        row.traits ?? "",
        row.desc ?? row.description ?? "",
      ].some((text) =>
        text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
      ),
  );
  const [deleting, setDeleting] = useState<Character | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(
    null,
  );
  const [reset, setReset] = useState(0);
  const editable =
    editor && "id" in editor
      ? rows?.find(({ id }) => id === editor.id)
      : undefined;
  if (!allowed) return <EmptyState title="没有权限管理人物" />;
  return (
    <section className="admin-characters">
      <header className="admin-workspace-heading">
        <h1>相关人物</h1>
        <p>查看和维护班史人物档案。</p>
      </header>
      <SearchToolbar
        title="人物档案"
        fields={{
          search: {
            label: "搜索人物档案",
            value: search,
            placeholder: "按姓名、史称或特征搜索",
          },
        }}
        count={visible?.length}
        onApply={(next) => {
          setSearch(next.search);
        }}
        actions={
          <Button
            type="button"
            size="sm"
            disabled={query.isError}
            onClick={() => {
              if (confirmDiscard()) setEditor({ mode: "new" });
            }}
          >
            添加人物
          </Button>
        }
      />
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
      {!rows ? (
        <EditorQueryState query={query} label="人物档案" />
      ) : visible?.length ? (
        <div className="admin-person-directory">
          <table aria-label="人物档案">
            <thead>
              <tr>
                <th scope="col">姓名与别号</th>
                <th scope="col" className="admin-person-directory__metadata">
                  基本信息
                </th>
                <th scope="col" className="admin-person-directory__profile">
                  特征与简介
                </th>
                <th scope="col" className="admin-person-directory__operation">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    <strong>{row.name}</strong>
                    {!!row.nicknames.length && (
                      <span className="admin-person-directory__secondary">
                        {row.nicknames.join(" · ")}
                      </span>
                    )}
                  </th>
                  <td className="admin-person-directory__metadata">
                    <span>{row.gender || "性别不详"}</span>
                    <span className="admin-person-directory__secondary">
                      初龄 {firstAge(row) || "不详"}
                    </span>
                  </td>
                  <td className="admin-person-directory__profile">
                    {row.traits && (
                      <span className="admin-person-directory__traits">
                        {row.traits}
                      </span>
                    )}
                    <span className="admin-person-directory__secondary admin-person-directory__excerpt">
                      {row.desc || row.description || "暂无简介"}
                    </span>
                  </td>
                  <td className="admin-person-directory__operation">
                    <div className="admin-person-actions">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditor({ mode: "view", id: row.id })}
                      >
                        查看
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={query.isError || pending}
                        onClick={() => {
                          if (confirmDiscard())
                            setEditor({ mode: "edit", id: row.id });
                        }}
                      >
                        编辑
                      </Button>
                      <details
                        className="admin-person-actions__more"
                        onKeyDown={(event) => {
                          if (
                            event.key === "Escape" &&
                            event.currentTarget.open
                          ) {
                            event.preventDefault();
                            event.stopPropagation();
                            event.currentTarget.open = false;
                            event.currentTarget
                              .querySelector("summary")
                              ?.focus();
                          }
                        }}
                      >
                        <summary aria-label={`更多操作：${row.name}`}>
                          <Ellipsis size={18} aria-hidden="true" />
                        </summary>
                        <div className="admin-person-actions__menu">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="admin-person-actions__delete"
                            disabled={
                              effectiveContentAccessLevel(identity) < 5 ||
                              pending ||
                              query.isError
                            }
                            title={
                              effectiveContentAccessLevel(identity) < 5
                                ? "删除人物需要 Lv.5 或委员会最高权限"
                                : undefined
                            }
                            onClick={() => setDeleting(row)}
                          >
                            删除
                          </Button>
                        </div>
                      </details>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          title={search.trim() ? "没有匹配的人物档案" : "暂无人物档案"}
        />
      )}
      <Dialog
        open={!!deleting}
        title="删除人物"
        onOpenChange={(open) => {
          if (!open && !pending) setDeleting(null);
        }}
      >
        {deleting && (
          <div className="admin-person-confirm">
            <p>确认删除“{deleting.name}”？仍有关联的人物不能删除。</p>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() => {
                setPending(true);
                void write(
                  "/api/characters/" + deleting.id,
                  "DELETE",
                  undefined,
                  deleting.revision,
                )
                  .then(
                    () => {
                      setNotice({ error: false, text: "已删除人物。" });
                      setDeleting(null);
                    },
                    (error: unknown) => {
                      setNotice({ error: true, text: writeError(error) });
                      setDeleting(null);
                    },
                  )
                  .finally(() => setPending(false));
              }}
            >
              确认删除
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => setDeleting(null)}
            >
              取消
            </Button>
          </div>
        )}
      </Dialog>
      {editor && (
        <Dialog
          open
          title={
            editor.mode === "new"
              ? "添加人物"
              : editor.mode === "view"
                ? "查看人物"
                : "编辑人物"
          }
          onOpenChange={(open) => {
            if (!open && (editor.mode === "view" || confirmDiscard()))
              setEditor(null);
          }}
        >
          <div className="editorial-shell editorial-dialog-body">
            {editor.mode === "new" ? (
              <PersonEditor
                onSaved={() => {
                  setNotice({ error: false, text: "已添加人物。" });
                  setEditor(null);
                }}
                reload={() => {
                  clearDirty();
                  setReset((next) => next + 1);
                }}
                key={reset}
              />
            ) : !rows ? (
              <EditorQueryState query={query} label="人物档案" />
            ) : !editable ? (
              <EmptyState title="人物暂不可访问" />
            ) : editor.mode === "view" ? (
              <CharacterDetail row={editable} />
            ) : (
              <PersonEditor
                onSaved={() => {
                  setNotice({ error: false, text: "已保存人物。" });
                  setEditor(null);
                }}
                row={editable}
                reload={async () => {
                  const result = await query.refetch();
                  if (!result.isSuccess) return false;
                  clearDirty();
                  setReset((next) => next + 1);
                  return true;
                }}
                key={reset}
              />
            )}
          </div>
        </Dialog>
      )}
    </section>
  );
}

function QuickPersonForm({ id, close }: { id: number; close: () => void }) {
  const { clearDirty } = useEditor();
  const query = useEditorQuery(
    ["quick-character", id],
    "/api/characters",
    characters,
  );
  const rows = queryData(query);
  const row = rows?.find((entry) => entry.id === id);
  const [reset, setReset] = useState(0);
  return (
    <div className="editorial-shell editorial-dialog-body">
      {!rows ? (
        <EditorQueryState query={query} label="人物档案" />
      ) : row ? (
        <PersonEditor
          row={row}
          key={reset}
          onSaved={close}
          reload={async () => {
            const result = await query.refetch();
            if (!result.isSuccess) return false;
            clearDirty();
            setReset((next) => next + 1);
            return true;
          }}
        />
      ) : (
        <EmptyState title="人物暂不可访问" />
      )}
    </div>
  );
}

// This entry is mounted only inside the public person detail route.
export function QuickPersonEdit({ id }: { id: number }) {
  const { snapshot } = useSession();
  const [open, setOpen] = useState(false);
  if (
    !snapshot.identity ||
    snapshot.status !== "authenticated" ||
    !roleAtLeast(snapshot.identity.role, "SupervisorGeneral")
  )
    return null;
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        编辑人物
      </Button>
      {open && (
        <Dialog
          open
          title="编辑人物"
          onOpenChange={(active) => {
            if (!active) setOpen(false);
          }}
        >
          <EditorProvider key={snapshot.epoch}>
            <QuickPersonForm id={id} close={() => setOpen(false)} />
          </EditorProvider>
        </Dialog>
      )}
    </>
  );
}
