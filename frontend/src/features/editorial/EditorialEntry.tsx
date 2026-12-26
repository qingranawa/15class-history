import { lazy } from "react";
import type { LegacySearch } from "@/app/legacy-routing";
import { EmptyState } from "@/components/ui/states";
import { roleAtLeast, useEditor } from "./lifecycle";
import { editorialNavigation } from "./navigation";

const Materials = lazy(() =>
  import("./Materials").then((module) => ({ default: module.Materials })),
);
const RecordWorkspace = lazy(() =>
  import("./RecordWorkspace").then((module) => ({
    default: module.RecordWorkspace,
  })),
);
const BiographyWorkspace = lazy(() =>
  import("./SectionWorkspace").then((module) => ({
    default: module.BiographyWorkspace,
  })),
);
const EditorialSection = lazy(() =>
  import("./SectionWorkspace").then((module) => ({
    default: module.EditorialSection,
  })),
);
const TimelineWorkspace = lazy(() =>
  import("./HistoryWorkspace").then((module) => ({
    default: module.TimelineWorkspace,
  })),
);
export type LifecycleTab =
  | "materials"
  | "drafts"
  | "review"
  | "published"
  | "committee"
  | "biography"
  | "timeline"
  | "topics"
  | "commemorations";
const tabs = editorialNavigation as ((typeof editorialNavigation)[number] & {
  id: LifecycleTab;
})[];
export function LifecyclePanel({
  tab,
  own = false,
  search,
  updateYear,
}: {
  tab: LifecycleTab;
  own?: boolean;
  search: LegacySearch;
  updateYear: (filter: {
    year: string;
    semester: string;
    source: string;
  }) => void;
}) {
  const { identity, markDirty, clearDirty, confirmDiscard } = useEditor();
  const guard = {
    dirty: markDirty,
    saved: clearDirty,
    discard: confirmDiscard,
  };
  if (own)
    return identity.rosterVerified && identity.accessLevel >= 1 ? (
      <BiographyWorkspace own {...guard} />
    ) : (
      <EmptyState title="仅完成班级身份认证的用户可编辑本人列传。" />
    );
  const entry = tabs.find(({ id }) => id === tab);
  if (!entry || !roleAtLeast(identity.role, entry.role))
    return <EmptyState title="没有权限打开此工作区。" />;
  switch (tab) {
    case "materials":
      return <Materials initialCreate={search.action === "create"} />;
    case "drafts":
    case "review":
    case "published":
      return (
        <RecordWorkspace
          mode={tab}
          initialCreate={search.action === "create"}
        />
      );
    case "biography":
      return <BiographyWorkspace own={false} {...guard} />;
    case "timeline":
      return (
        <TimelineWorkspace search={search} update={updateYear} {...guard} />
      );
    case "committee":
    case "topics":
    case "commemorations":
      return <EditorialSection mode={tab} {...guard} />;
  }
}
