import { useRef, useState, type ReactNode } from "react";
import { Link2, Trash2 } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { FieldSelect } from "@/components/ui/select";
import { recordManagementLevel } from "@/session/committee-roles";
import { EditorQueryState, useEditor, useEditorQuery } from "./lifecycle";

export const relationCategory = {
  zhengshi: "正史",
  waishi: "外史",
  xishi: "戏史",
};
const recordChoice = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  type: z.enum(["zhengshi", "waishi", "xishi"]),
  access_level: z.number().int().min(0).max(6),
});
export const relationChoicesSchema = z.array(recordChoice);
const relationSchema = z.array(
  z.object({
    id: z.number().int().positive(),
    revision: z.number().int().positive(),
    target_record_id: z.number().int().positive(),
    title: z.string(),
    type: recordChoice.shape.type,
    relation_type: z.string(),
    description: z.string().nullish(),
  }),
);
const detailSchema = z.object({
  title: z.string(),
  content: z.string().nullish(),
  notes: z.string().nullish(),
});
type Relation = {
  id: number;
  revision: number;
  target: number;
  title: string;
  category: keyof typeof relationCategory;
  type: string;
  description: string;
};
const mapRelation = (
  row: z.infer<typeof relationSchema>[number],
): Relation => ({
  id: row.id,
  revision: row.revision,
  target: row.target_record_id,
  title: row.title,
  category: row.type,
  type: row.relation_type,
  description: row.description ?? "",
});

function RelatedDetail({ id, close }: { id: number; close: () => void }) {
  const query = useEditorQuery(
    ["relation-detail", id],
    `/api/records/${id}`,
    detailSchema,
  );
  return (
    <Dialog
      open
      title="关联史事详情"
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {query.isError || !query.data ? (
        <EditorQueryState query={query} label="史事详情" />
      ) : (
        <article className="editorial-prose">
          <h3>{query.data.title}</h3>
          <p>{query.data.content || "暂无可显示的正文"}</p>
          {query.data.notes && <p>{query.data.notes}</p>}
        </article>
      )}
    </Dialog>
  );
}

export type RelationControls = {
  editor: ReactNode;
  saveRelations: () => Promise<void>;
};

/** 所有关联修改先保存在表单内，提交史事后才写入。 */
export function RecordRelationEditor({
  recordId,
  children,
  loading,
}: {
  recordId: number;
  children: (controls: RelationControls) => ReactNode;
  loading?: ReactNode;
}) {
  const relations = useEditorQuery(
    ["edit-relations", recordId],
    `/api/records/${recordId}/relations`,
    relationSchema,
  );
  const choices = useEditorQuery(
    ["edit-relation-choices"],
    "/api/records",
    relationChoicesSchema,
  );
  if (relations.isError)
    return <EditorQueryState query={relations} label="关联史事" />;
  if (choices.isError)
    return <EditorQueryState query={choices} label="可关联史事" />;
  if (!relations.data)
    return loading ?? <EditorQueryState query={relations} label="关联史事" />;
  if (!choices.data)
    return loading ?? <EditorQueryState query={choices} label="可关联史事" />;
  return (
    <LoadedRelationEditor
      key={recordId}
      recordId={recordId}
      initial={relations.data.map(mapRelation)}
      choices={choices.data}
    >
      {children}
    </LoadedRelationEditor>
  );
}

function LoadedRelationEditor({
  recordId,
  initial,
  choices,
  children,
}: {
  recordId: number;
  initial: Relation[];
  choices: z.infer<typeof relationChoicesSchema>;
  children: (controls: RelationControls) => ReactNode;
}) {
  const { write, markDirty, identity } = useEditor();
  const [original] = useState(initial);
  const [rows, setRows] = useState(initial);
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState<number | null>(null);
  const nextId = useRef(-1);
  const completed = useRef(new Set<string>());
  const [partlySaved, setPartlySaved] = useState(false);
  const level = recordManagementLevel(identity);
  const available = choices.filter(
    (item) =>
      item.id !== recordId &&
      item.access_level <= level &&
      !rows.some((row) => row.target === item.id) &&
      item.title.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()),
  );
  function change(next: Relation[]) {
    if (completed.current.size) return;
    setRows(next);
    markDirty();
  }
  function add() {
    const target = available.find((item) => String(item.id) === selected);
    if (!target) return;
    change([
      ...rows,
      {
        id: nextId.current--,
        revision: 0,
        target: target.id,
        title: target.title,
        category: target.type,
        type: "补充",
        description: "",
      },
    ]);
    setSelected("");
    setTerm("");
  }
  function update(id: number, patch: Partial<Relation>) {
    change(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }
  async function saveRelations() {
    async function once(key: string, operation: () => Promise<void>) {
      if (completed.current.has(key)) return;
      await operation();
      completed.current.add(key);
      setPartlySaved(true);
    }
    for (const row of original) {
      const next = rows.find((item) => item.id === row.id);
      if (!next)
        await once(`delete:${row.id}`, () =>
          write(
            `/api/relations/${row.id}`,
            "DELETE",
            undefined,
            row.revision,
            true,
          ),
        );
      else if (next.type !== row.type || next.description !== row.description) {
        await once(`update:${row.id}`, () =>
          write(
            `/api/relations/${row.id}`,
            "PUT",
            {
              relationType: next.type.trim(),
              description: next.description.trim(),
            },
            row.revision,
            true,
          ),
        );
      }
    }
    for (const row of rows.filter((item) => item.id < 0)) {
      await once(`create:${row.id}`, () =>
        write(
          `/api/records/${recordId}/relations`,
          "POST",
          {
            targetRecordId: row.target,
            relationType: row.type.trim(),
            description: row.description.trim(),
          },
          undefined,
          true,
        ),
      );
    }
  }
  const editor = (
    <section className="record-relation-editor" aria-label="关联史事">
      <h3>
        <Link2 size={20} strokeWidth={1.75} aria-hidden="true" /> 关联史事
      </h3>
      <p>关联修改将在保存史事时提交。</p>
      {partlySaved && (
        <p role="status">
          部分关联已保存。请完成剩余提交；修改已经保存的关联前，须重新读取服务器修订。
        </p>
      )}
      <Input type="hidden" value={rows.map((row) => row.target).join(",")} />
      {rows.length ? (
        <ul>
          {rows.map((row) => (
            <li key={row.id}>
              <div className="record-relation-editor__heading">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setPreview(row.target)}
                >
                  {row.title}
                </Button>
                <span>{relationCategory[row.category]}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={partlySaved}
                  aria-label={`移除${row.title}的关联`}
                  onClick={() =>
                    change(rows.filter((item) => item.id !== row.id))
                  }
                >
                  <Trash2 size={18} strokeWidth={1.75} />
                </Button>
              </div>
              <label>
                关联类型
                <Input
                  required
                  disabled={partlySaved}
                  maxLength={80}
                  value={row.type}
                  onChange={(e) =>
                    update(row.id, { type: e.currentTarget.value })
                  }
                />
              </label>
              <label>
                说明
                <Textarea
                  maxLength={1000}
                  disabled={partlySaved}
                  value={row.description}
                  onChange={(e) =>
                    update(row.id, { description: e.currentTarget.value })
                  }
                />
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p>暂无关联史事。</p>
      )}
      <div className="record-relation-editor__add" data-dirty-ignore="">
        <label>
          搜索史事
          <Input
            type="search"
            value={term}
            onChange={(e) => {
              setTerm(e.currentTarget.value);
              setSelected("");
            }}
          />
        </label>
        <div className="ui-form-field">
          <span>选择史事</span>
          <FieldSelect
            label="选择关联史事"
            value={selected}
            onChange={setSelected}
            options={[
              ["", "请选择"],
              ...available.map(
                (item) =>
                  [
                    String(item.id),
                    `${item.title} · ${relationCategory[item.type]}`,
                  ] as const,
              ),
            ]}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={
            partlySaved ||
            !selected ||
            !available.some((item) => String(item.id) === selected)
          }
          onClick={add}
        >
          新增关联
        </Button>
      </div>
      {preview !== null && (
        <RelatedDetail id={preview} close={() => setPreview(null)} />
      )}
    </section>
  );
  return children({ editor, saveRelations });
}
