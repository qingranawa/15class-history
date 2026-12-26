import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useEditor, useEditorQuery, EditorQueryState } from "./lifecycle";
import { Input } from "@/components/ui/controls";
import { FieldSelect } from "@/components/ui/select";
import { recordManagementLevel } from "@/session/committee-roles";
import {
  RecordRelationEditor,
  type RelationControls,
  relationChoicesSchema,
  relationCategory,
} from "./RecordRelationEditor";
import { useSave } from "./record-workspace-common";
/** 从草稿工作区选择可访问史事，保留原关联入口的管理范围。 */
function RecordRelationChooser({
  children,
}: {
  children: (controls: RelationControls) => ReactNode;
}) {
  const { identity, confirmDiscard } = useEditor();
  const choices = useEditorQuery(
    ["edit-relation-choices"],
    "/api/records",
    relationChoicesSchema,
  );
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState("");
  if (choices.isError || !choices.data)
    return <EditorQueryState query={choices} label="可关联史事" />;
  const available = choices.data.filter(
    (item) =>
      item.access_level <= recordManagementLevel(identity) &&
      item.title.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()),
  );
  return (
    <div className="editorial-form">
      <label>
        搜索史事
        <Input
          type="search"
          value={term}
          onChange={(event) => setTerm(event.currentTarget.value)}
        />
      </label>
      <div className="ui-form-field">
        <span>编辑对象</span>
        <FieldSelect
          label="选择编辑史事"
          value={selected}
          onChange={(value) => {
            if (confirmDiscard()) setSelected(value);
          }}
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
      {selected && (
        <RecordRelationEditor key={selected} recordId={Number(selected)}>
          {children}
        </RecordRelationEditor>
      )}
    </div>
  );
}

function RelationOnlyForm({
  saveRelations,
  editor,
  close,
}: {
  saveRelations: () => Promise<void>;
  editor: ReactNode;
  close: () => void;
}) {
  const { clearDirty, refreshQueries, markDirty } = useEditor();
  const save = useSave(async () => {
    clearDirty();
    refreshQueries();
    close();
  }, true);
  return (
    <form
      className="editorial-form"
      onSubmit={(event) => {
        event.preventDefault();
        markDirty();
        void save.run(saveRelations);
      }}
    >
      <fieldset disabled={save.busy || save.blocked}>
        {editor}
        <Button type="submit" variant="outline">
          保存关联
        </Button>
      </fieldset>
      {save.note}
    </form>
  );
}

export function RecordRelationDialog({ close }: { close: () => void }) {
  const { confirmDiscard, refreshQueries } = useEditor();
  return (
    <Dialog
      open
      title="编辑史事关联"
      onOpenChange={(open) => {
        if (!open && confirmDiscard()) {
          close();
          refreshQueries();
        }
      }}
    >
      <RecordRelationChooser>
        {(controls) => <RelationOnlyForm {...controls} close={close} />}
      </RecordRelationChooser>
    </Dialog>
  );
}
