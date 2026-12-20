import { useState } from "react";
import { z } from "zod";
import { Dialog } from "@/components/ui/dialog";
import { LEGACY_GRADES } from "@/app/legacy-routing";
import { useSession } from "@/session/session-context";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { effectiveContentAccessLevel } from "@/session/committee-roles";
import {
  accessLevel,
  EditorProvider,
  EditorialInputError,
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
import {
  AssociationPicker,
  formIds,
  formValue,
  SafeForm,
} from "@/features/editorial/SectionForms";
import { ids } from "@/features/editorial/section-editor-data";

import { Input, Select, Textarea } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";

const types = ["zhengshi", "waishi", "xishi"] as const;
const recordShape = z.object({
  id: integerId,
  status: z.string(),
  title: z.string(),
  grade: z.string(),
  date: shortText,
  type: z.enum(types),
  revision,
  access_level: accessLevel,
  related_character_ids: z.union([z.string(), z.array(integerId)]).nullish(),
});
const versionsShape = z.array(
  z.object({
    record_id: integerId,
    is_original: z.union([z.boolean(), z.literal(0), z.literal(1)]),
    status: z.string(),
    access_level: accessLevel,
    body: shortText,
    notes: shortText,
    commentary: shortText,
  }),
);

function RecordForm({ id, close }: { id: number; close: () => void }) {
  const { identity, write } = useEditor();
  const rowQuery = useEditorQuery(
    ["quick-record", id],
    "/api/records/" + id,
    recordShape,
  );
  const row = rowQuery.isFetching ? undefined : queryData(rowQuery);
  const contentLevel = effectiveContentAccessLevel(identity);
  const allowed =
    !!row &&
    row.id === id &&
    row.status === "approved" &&
    row.access_level <= contentLevel;
  const versions = useEditorQuery(
    ["quick-versions", id],
    "/api/records/" + id + "/versions",
    versionsShape,
    allowed,
  );
  const peopleQuery = useEditorQuery(
    ["quick-people"],
    "/api/characters",
    personChoices,
    allowed,
  );
  const rows = versions.isFetching ? undefined : queryData(versions);
  const people = peopleQuery.isFetching ? undefined : queryData(peopleQuery);
  const [manual, setManual] = useState<boolean | null>(null);
  const [formKey, setFormKey] = useState(0);
  if (!row) return <EditorQueryState query={rowQuery} label="史事" />;
  if (!allowed) return <p role="alert">史事不再可编辑。</p>;
  if (!rows) return <EditorQueryState query={versions} label="原文" />;
  if (!people) return <EditorQueryState query={peopleQuery} label="人物" />;
  const original = rows.filter(
    (version) =>
      version.is_original &&
      version.record_id === id &&
      version.status === "published" &&
      version.access_level >= row.access_level &&
      version.access_level <= contentLevel,
  );
  const source = original.length === 1 ? original[0] : undefined;
  if (!source) return <p role="alert">无法确认可编辑的已发布原文。</p>;
  const raw = row.related_character_ids;
  const initiallyManual =
    Array.isArray(raw) ||
    (typeof raw === "string" && raw.trim().startsWith("["));
  const related = manual ?? initiallyManual;
  return (
    <SafeForm
      key={formKey}
      after={close}
      reload={() => {
        if (!window.confirm("确认放弃待保存内容并重新读取？")) return;
        void Promise.all([
          rowQuery.refetch(),
          versions.refetch(),
          peopleQuery.refetch(),
        ]).then(() => {
          setManual(null);
          setFormKey((key) => key + 1);
        });
      }}
      save={async (data) => {
        const title = formValue(data, "title").trim();
        if (!title) throw new EditorialInputError("标题不能为空。");
        await write(
          "/api/records/" + id,
          "PUT",
          {
            title,
            grade: formValue(data, "grade"),
            type: formValue(data, "type"),
            date: formValue(data, "date"),
            content: formValue(data, "body"),
            honorific: formValue(data, "commentary"),
            notes: formValue(data, "notes"),
            related_character_ids: related
              ? formIds(data, "RelatedCharacterIds")
              : null,
          },
          row.revision,
        );
      }}
    >
      <label>
        标题
        <Input name="title" defaultValue={row.title} required />
      </label>
      <label>
        学期
        <Select name="grade" defaultValue={row.grade}>
          {[...new Set([row.grade, ...LEGACY_GRADES])].map((value) => (
            <option value={value} key={value}>
              {value || "未设置"}
            </option>
          ))}
        </Select>
      </label>
      <label>
        类别
        <Select name="type" defaultValue={row.type}>
          <option value="zhengshi">正史</option>
          <option value="waishi">外史</option>
          <option value="xishi">戏史</option>
        </Select>
      </label>
      <label>
        日期
        <Input name="date" defaultValue={row.date ?? ""} />
      </label>
      <label>
        原文
        <Textarea name="body" rows={9} defaultValue={source.body ?? ""} />
      </label>
      <label>
        史评
        <Textarea name="commentary" defaultValue={source.commentary ?? ""} />
      </label>
      <label>
        注释
        <Textarea name="notes" defaultValue={source.notes ?? ""} />
      </label>
      <label>
        关联方式
        <Select
          value={related ? "manual" : "auto"}
          onChange={(event) =>
            setManual(event.currentTarget.value === "manual")
          }
        >
          <option value="auto">按姓名和别名自动识别</option>
          <option value="manual">手动指定人物</option>
        </Select>
      </label>
      {related && (
        <AssociationPicker
          name="RelatedCharacterIds"
          label="关联人物"
          initial={ids(raw)}
          choices={people.map((person) => ({
            id: person.id,
            label: person.name,
          }))}
        />
      )}
    </SafeForm>
  );
}

export function QuickRecordEdit({ id }: { id: number }) {
  const { snapshot } = useSession();
  const [open, setOpen] = useState(false);
  if (
    !appBrowserCredentials.isSiteScope() ||
    snapshot.status !== "authenticated" ||
    !snapshot.identity ||
    !roleAtLeast(snapshot.identity.role, "SupervisorGeneral")
  )
    return null;
  return (
    <>
      <Button
        variant="unstyled"
        type="button"
        className="text-link"
        onClick={() => setOpen(true)}
      >
        编辑史事
      </Button>
      {open && (
        <Dialog open title="编辑史事" onOpenChange={(next) => setOpen(next)}>
          <div className="editorial-shell">
            <EditorProvider key={snapshot.epoch}>
              <RecordForm id={id} close={() => setOpen(false)} />
            </EditorProvider>
          </div>
        </Dialog>
      )}
    </>
  );
}
