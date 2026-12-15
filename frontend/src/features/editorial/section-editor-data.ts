import { z } from "zod";
import { accessLevel, integerId, revision, shortText } from "./lifecycle";

const idList = z.union([z.array(integerId), z.string()]).nullish();
export function ids(input: unknown): number[] {
  let value = input;
  if (typeof input === "string") {
    try { value = JSON.parse(input) as unknown; } catch { return []; }
  }
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is number => typeof entry === "number" &&
    Number.isSafeInteger(entry) && entry > 0))];
}

const base = z.object({ id: integerId, title: z.string(), revision, access_level: accessLevel });
const article = base.extend({ status: z.string(), body: shortText, related_record_ids: idList });
export const biography = article.extend({
  person_name: shortText,
  identity_issue: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
});
export const biographyHistory = z.array(z.object({
  id: integerId, snapshot: z.string(), editor_name: shortText, editor_kind: z.string(), created_at: shortText,
}));
export const historyItems = z.array(article.extend({
  event_date: shortText, notes: shortText, commentary: shortText, related_character_ids: idList,
}));
export const topics = z.array(base.extend({
  status: z.string(), cover_image: shortText, summary: shortText,
  display_order: z.number().int(), sort_mode: z.enum(["chronology", "custom"]),
  records: z.array(z.object({ id: integerId })),
}));
export const memorials = z.array(base.extend({
  month: z.number().int(), day: z.number().int(), event_year: z.number().int().nullable(),
  yearsSince: z.number().int().nonnegative().nullable(),
  description: shortText, related_record_ids: idList, related_topic_ids: idList,
  enabled: z.union([z.boolean(), z.literal(0), z.literal(1)]),
  display_from: shortText, display_until: shortText,
}));
export const timeline = z.array(base.extend({
  source_type: z.enum(["record", "committee_history"]),
  source_id: integerId, event_date: shortText, summary: shortText, importance: z.number().int(), display_order: z.number().int(),
}));
export const relations = z.array(base.extend({
  target_record_id: integerId, relation_type: z.string(), date: shortText,
}));

export type Biography = z.infer<typeof biography>;
type Common = { id: number; revision: number; title: string; level: number; fields: Record<string, FieldValue> };
export type FieldValue = string | number | number[] | boolean | null;
export function mapCommittee(row: z.infer<typeof historyItems>[number]): Common {
  return {
    id: row.id, revision: row.revision, title: row.title, level: row.access_level,
    fields: { title: row.title, accessLevel: row.access_level, body: row.body ?? "", eventDate: row.event_date ?? "",
      notes: row.notes ?? "", commentary: row.commentary ?? "", status: row.status,
      relatedRecordIds: ids(row.related_record_ids), relatedCharacterIds: ids(row.related_character_ids) },
  };
}
export function mapTopic(row: z.infer<typeof topics>[number]): Common {
  return {
    id: row.id, revision: row.revision, title: row.title, level: row.access_level,
    fields: { title: row.title, accessLevel: row.access_level, summary: row.summary ?? "", coverImage: row.cover_image ?? "",
      status: row.status, sortMode: row.sort_mode, displayOrder: row.display_order, recordIds: row.records.map((record) => record.id) },
  };
}
export function mapMemorial(row: z.infer<typeof memorials>[number]): Common {
  return {
    id: row.id, revision: row.revision, title: row.title, level: row.access_level,
    fields: { title: row.title, accessLevel: row.access_level, month: row.month, day: row.day,
      eventYear: row.event_year, yearsSince: row.yearsSince, description: row.description ?? "", relatedRecordIds: ids(row.related_record_ids),
      relatedTopicIds: ids(row.related_topic_ids), enabled: !!row.enabled,
      displayFrom: row.display_from ?? "", displayUntil: row.display_until ?? "" },
  };
}
