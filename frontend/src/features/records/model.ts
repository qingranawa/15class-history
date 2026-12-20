import {
  isKnownLegacyView,
  LEGACY_GRADES,
  type LegacyGrade,
  type LegacySearch,
  type LegacyView,
} from "../../app/legacy-routing.ts";

export const RECORD_TYPES = ["zhengshi", "waishi", "xishi"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export type RecordSort = "date" | "characters" | "length";
export const DEFAULT_GRADE: LegacyGrade = "八上";
export const LATEST_COUNT = 10;

export function isLegacyGrade(value: unknown): value is LegacyGrade {
  return typeof value === "string" && LEGACY_GRADES.includes(value as LegacyGrade);
}

export function getArchiveView(search: LegacySearch, defaultGrade: LegacyGrade) {
  const view: LegacyView = isKnownLegacyView(search.view) ? search.view : "grade";
  const grade = view === "grade"
    ? isLegacyGrade(search.grade) ? search.grade : defaultGrade
    : undefined;
  const type: RecordType | undefined =
    view === "latest" || view === "grade" ? "zhengshi" :
    view === "zhengshi" || view === "waishi" || view === "xishi" ? view : undefined;
  const sort: RecordSort = search.recordSort === "characters" || search.recordSort === "length"
    ? search.recordSort
    : "date";
  const label = {
    grade: `正史 · ${grade}`,
    zhengshi: "全部正史",
    waishi: "外史",
    xishi: "戏史",
    latest: "最新史事",
    characters: "相关人物",
    biographies: "列传",
    committee: "委员会史",
    timeline: "大事年表",
    topics: "专题史",
    stats: "统计",
  }[view];
  let savedLayout: string | null = null;
  if (search.layout === undefined && typeof window !== "undefined") {
    try {
      savedLayout = window.localStorage.getItem("15class-history-layout");
    } catch {
      /* storage can be disabled */
    }
  }
  return {
    view,
    grade,
    type,
    sort,
    label,
    descending: search.recordOrder === "desc",
    grid:
      search.layout === "grid" ||
      (search.layout === undefined && savedLayout === "grid"),
    readingId: parseRecordId(search.readingRecord),
  };
}

export function chapterView(view: LegacyView) {
  if (view === "biographies" || view === "committee" || view === "timeline" || view === "topics") {
    return view;
  }
}
export type ChapterView = NonNullable<ReturnType<typeof chapterView>>;

export function parseRecordId(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) {
    return undefined;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export function withoutRecordReader(search: LegacySearch): LegacySearch {
  const next = { ...search };
  delete next.readingRecord;
  delete next.readingPerson;
  return next;
}

function dateParts(value: string): [number, number, number] | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|T\d{2}:\d{2})/.exec(value);
  if (!iso) return;
  const year = Number(iso[1]), month = Number(iso[2]), day = Number(iso[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return;
  if (value.length === 10) return [year, month, day];
  const local = new Date(value);
  if (Number.isNaN(local.getTime())) return;
  return [local.getFullYear(), local.getMonth() + 1, local.getDate()];
}

export function calendarDateLabel(value: string) {
  const parts = dateParts(value);
  return parts && `${parts[0]}年${parts[1]}月${parts[2]}日`;
}

export function dateKey(value: string) {
  const parts = dateParts(value);
  return parts && parts[0] * 10000 + parts[1] * 100 + parts[2];
}

export function previewText(value: string) {
  return value.replace(/\[\/?(?:b|l|=|poem)\]/g, "");
}
