import type { ArchivePerson } from "./archive-people-data";
import { searchableText } from "./record-projection";
import type { ArchiveRecord } from "./data";

// An explicit empty array disables automatic matches, just like any other
// manual selection. Prepare once per record, not once per record/person pair.
export function characterMatcher(record: ArchiveRecord): (person: ArchivePerson) => boolean {
  let manual: unknown = record.related_character_ids;
  if (typeof manual === "string") {
    try { manual = JSON.parse(manual) as unknown; }
    catch { manual = null; }
  }
  if (Array.isArray(manual)) {
    const ids = new Set(manual.filter((id) => Number.isSafeInteger(id) && id > 0));
    return (person) => ids.has(person.id);
  }
  const text = `${record.title} ${searchableText(record).content ?? ""}`
    .replace(/\[\/?[a-z=]+\]/g, "").toLowerCase();
  return ({ name, nicknames }) => [name, ...(nicknames ?? [])]
    .some((alias) => alias.trim() !== "" && text.includes(alias.toLowerCase()));
}
