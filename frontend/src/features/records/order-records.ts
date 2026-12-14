import type { ArchivePerson } from "./archive-people-data";
import { searchableText } from "./record-projection";
import type { ArchiveRecord } from "./data";
import { dateKey, LATEST_COUNT, type getArchiveView } from "./model";
import { characterMatcher } from "./record-matches";

export function orderRecords(
  records: ArchiveRecord[],
  people: ArchivePerson[],
  state: Pick<ReturnType<typeof getArchiveView>, "grade" | "view" | "sort" | "descending">,
): ArchiveRecord[] {
  const choices = state.grade ? records.filter((row) => row.grade === state.grade) : records;
  const latest = state.view === "latest";
  const value = latest || state.sort === "date" ? (row: ArchiveRecord) => dateKey(row.date ?? "")
    : state.sort === "characters" ? (row: ArchiveRecord) => people.filter(characterMatcher(row)).length
      : (row: ArchiveRecord) => (searchableText(row).content ?? "").length;
  const rows = choices.map((row) => ({ row, value: value(row) }));
  const sorted = rows.filter((entry) => !latest || entry.value !== undefined)
    .sort((a, b) => a.value === undefined ? (b.value === undefined ? 0 : 1)
      : b.value === undefined ? -1
        : (latest || state.descending ? b.value - a.value : a.value - b.value))
    .map(({ row }) => row);
  return latest ? sorted.slice(0, LATEST_COUNT) : sorted;
}
