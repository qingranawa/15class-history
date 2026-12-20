import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useSession } from "@/session/session-context";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { recordManagementLevel } from "@/session/committee-roles";
import { useToast } from "@/components/shared/ToastProvider";
import {
  EditorProvider,
  EditorQueryState,
  roleAtLeast,
  useEditor,
  useEditorQuery,
  queryData,
} from "@/features/editorial/lifecycle";
import {
  RecordForm,
  recordSchema,
  versionsSchema,
} from "@/features/editorial/RecordWorkspace";

function QuickRecordForm({ id, close }: { id: number; close: () => void }) {
  const { identity } = useEditor();
  const recordQuery = useEditorQuery(
    ["quick-record", id],
    `/api/records/${id}`,
    recordSchema,
    true,
    0,
  );
  const record = recordQuery.isFetchedAfterMount
    ? queryData(recordQuery)
    : undefined;
  const versions = useEditorQuery(
    ["quick-versions", id],
    `/api/records/${id}/versions`,
    versionsSchema,
    !!record,
    0,
  );
  const rows = versions.isFetchedAfterMount ? queryData(versions) : undefined;
  if (!record) return <EditorQueryState query={recordQuery} label="史事" />;
  if (
    record.id !== id ||
    record.status !== "approved" ||
    record.access_level > recordManagementLevel(identity)
  ) {
    return <p role="alert">史事不再可编辑。</p>;
  }
  if (!rows) return <EditorQueryState query={versions} label="史事原文" />;
  const originals = rows.filter(
    (row) =>
      row.record_id === id &&
      row.is_original &&
      row.status === "published" &&
      row.access_level >= record.access_level &&
      row.access_level <= recordManagementLevel(identity),
  );
  if (originals.length !== 1 || !originals[0])
    return <p role="alert">无法确认可编辑的已发布原文。</p>;
  return (
    <QuickRecordDraft
      key={id}
      record={record}
      original={originals[0]}
      close={close}
    />
  );
}

function QuickRecordDraft({
  record,
  original,
  close,
}: {
  record: NonNullable<Parameters<typeof RecordForm>[0]["record"]>;
  original: NonNullable<Parameters<typeof RecordForm>[0]["original"]>;
  close: () => void;
}) {
  const { showToast } = useToast();
  // Keep the write revision paired with the values originally loaded into
  // the form. Background refresh must not silently advance an open draft.
  const [draft] = useState(() => ({ record, original }));
  return (
    <div className="quick-record-edit">
      <RecordForm
        record={draft.record}
        original={draft.original}
        finish={async () => {
          showToast({ title: "史事已保存", variant: "success" });
          close();
        }}
        cancel={() => close()}
      />
    </div>
  );
}

function QuickDialog({ id, close }: { id: number; close: () => void }) {
  const { confirmDiscard } = useEditor();
  useEffect(() => {
    const beforeChange = (event: Event) => {
      if (!confirmDiscard()) event.preventDefault();
    };
    window.addEventListener("archive-reader-before-change", beforeChange);
    return () =>
      window.removeEventListener("archive-reader-before-change", beforeChange);
  }, [confirmDiscard]);
  return (
    <Dialog
      open
      title="编辑史事"
      onOpenChange={(open) => {
        if (!open && confirmDiscard()) close();
      }}
    >
      <QuickRecordForm id={id} close={close} />
    </Dialog>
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
        <div className="editorial-shell">
          <EditorProvider key={snapshot.epoch}>
            <QuickDialog id={id} close={() => setOpen(false)} />
          </EditorProvider>
        </div>
      )}
    </>
  );
}
