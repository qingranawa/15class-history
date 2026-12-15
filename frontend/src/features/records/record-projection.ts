import type { ArchiveRecord } from "./data";

// A signed-in, verified full-text search may use a separately published
// version, but ordinary cards render only their own public excerpt.
export function searchableText(record: ArchiveRecord) {
  return record.indexedText ?? record;
}
