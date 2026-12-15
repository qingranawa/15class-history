import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useReadSession } from "./data";
import type { ChapterView } from "./model";

const id = z.number().int().positive();
const level = z.number().int().min(0).max(5);
const common = z.object({
  id,
  title: z.string().min(1),
  status: z.string(),
  access_level: level,
});
const article = common.extend({
  body: z.string(),
  related_record_ids: z.array(id).nullish(),
});
const biographies = z.array(article.extend({
  person_name: z.string().nullish(),
}));
const histories = z.array(article.extend({
  event_date: z.string().nullish(),
  notes: z.string().nullish(),
  commentary: z.string().nullish(),
}));
const topics = z.array(common.extend({
  summary: z.string().nullish(),
  cover_image: z.string().nullish(),
  // Discard embedded titles: for staff, this response may contain unapproved parents.
  records: z.array(z.object({ id })),
}));
const entries = z.array(z.object({
  id,
  source_type: z.enum(["record", "committee_history"]),
  source_id: id,
  event_date: z.string().nullish(),
  summary: z.string().nullish(),
  display_order: z.number().int(),
  access_level: level,
}));

export type YearFilter = { year: string; semester: string; source: string };
export const allYears: YearFilter = { year: "", semester: "", source: "" };
export type YearEntry = z.infer<typeof entries>[number];
export type Chapter = {
  id: number;
  title: string;
  body: string;
  recordIds: number[];
} & (
  | { kind: "biography"; person: string }
  | { kind: "committee"; date: string; notes: string; commentary: string }
  | { kind: "topic"; cover: string }
);

function timelinePath(filters: YearFilter) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  return query.toString() ? `/api/timeline?${query}` : "/api/timeline";
}

type ChapterData = { chapters: Chapter[]; events: YearEntry[] };

export function useReadingSections(view: ChapterView, filters: YearFilter) {
  const session = useReadSession();
  return useQuery({
    queryKey: [...session.key, "reading", view, filters],
    enabled: session.ready,
    networkMode: "always",
    gcTime: 0,
    queryFn: async ({ signal }): Promise<ChapterData> => {
      const published = (row: z.infer<typeof common>) =>
        row.status === "published" && row.access_level <= session.level;
      if (view === "biographies") {
        const rows = await session.scopedRequest("/api/biographies", biographies, { signal });
        return {
          chapters: rows.filter(published).map((row) => ({
            kind: "biography", id: row.id, title: row.title, body: row.body,
            // Only the server's verified projection can supply the identity.
            person: row.person_name?.trim() ?? "", recordIds: row.related_record_ids ?? [],
          })),
          events: [],
        };
      }
      if (view === "topics") {
        const rows = await session.scopedRequest("/api/topics", topics, { signal });
        return {
          chapters: rows.filter(published).map((row) => ({
            kind: "topic", id: row.id, title: row.title, body: row.summary ?? "",
            cover: row.cover_image ?? "",
            // Keep the server's chronology/custom order; resolve through the approved catalogue.
            recordIds: row.records.map((item) => item.id),
          })),
          events: [],
        };
      }
      const [committee, events] = await Promise.all([
        session.scopedRequest("/api/committee-history", histories, { signal }),
        view === "timeline" ? session.scopedRequest(timelinePath(filters), entries, { signal }) : Promise.resolve([]),
      ]);
      return {
        chapters: committee.filter(published).map((row) => ({
          kind: "committee" as const, id: row.id, title: row.title, body: row.body,
          date: row.event_date ?? "", notes: row.notes ?? "", commentary: row.commentary ?? "",
          recordIds: row.related_record_ids ?? [],
        })).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999")),
        events: events.filter((event) => event.access_level <= session.level &&
          (!filters.source || filters.source === event.source_type) &&
          (!filters.year || event.event_date?.slice(0, 4) === filters.year))
          .sort((a, b) => (a.event_date || "9999").localeCompare(b.event_date || "9999") ||
            a.display_order - b.display_order),
      };
    },
  });
}
