import type { ArchivePerson } from "./archive-people-data";
import { searchableText } from "./record-projection";
import type { ArchiveRecord } from "./data";
import { dateKey, previewText } from "./model";
import { characterMatcher } from "./record-matches";

export const searchModes = [
  ["all", "全部"], ["character", "人物"], ["date", "时间"], ["grade", "年级"],
] as const;
export type SearchMode = (typeof searchModes)[number][0];
export type SearchFilter = {
  mode: SearchMode;
  personId: string;
  start: string;
  end: string;
  grade: string;
};
export const defaultFilter: SearchFilter = { mode: "all", personId: "", start: "", end: "", grade: "" };

export function findRecords(
  rows: readonly ArchiveRecord[], people: readonly ArchivePerson[], keyword: string, filter: SearchFilter,
) {
  const needle = keyword.trim().toLowerCase();
  const person = people.find(({ id }) => String(id) === filter.personId);
  const start = dateKey(filter.start);
  const end = dateKey(filter.end);
  return rows.filter((record) => {
    if (filter.mode === "character" && filter.personId && (!person || !characterMatcher(record)(person))) {
      return false;
    }
    if (filter.mode === "date") {
      const date = dateKey(record.date ?? "");
      if (date === undefined || (start !== undefined && date < start) || (end !== undefined && date > end)) {
        return false;
      }
    }
    if (filter.mode === "grade" && filter.grade && record.grade !== filter.grade) return false;
    if (!needle) return true;
    const { content, honorific, notes } = searchableText(record);
    return [record.title, content, honorific, notes].some((field) => field?.toLowerCase().includes(needle));
  });
}

// Prefer a snippet around the hit, including matches in annotations and
// commentary. Treat markup as text throughout, never produce HTML.
export function resultSnippet(record: ArchiveRecord, keyword: string) {
  const { content, honorific, notes } = searchableText(record);
  const needle = keyword.trim().toLowerCase();
  const fields = [
    { label: "", text: previewText(content ?? "") },
    { label: "史评：", text: honorific ?? "" },
    { label: "注释：", text: notes ?? "" },
  ];
  const field = fields.find(({ text }) => text && text.toLowerCase().includes(needle)) ?? fields[0]!;
  const match = field.text.toLowerCase().indexOf(needle);
  const from = Math.max(0, match - 24);
  const to = from + Math.max(80, needle.length + 40);
  if (!field.text) return "";
  return field.label + (from ? "…" : "") + field.text.slice(from, to) + (to < field.text.length ? "…" : "");
}
