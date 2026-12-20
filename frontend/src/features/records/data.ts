import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { z } from "zod";
import { createApiClient, type ApiClient } from "@/api/client";
import { useSession } from "@/session/session-context";
import { effectiveContentAccessLevel } from "@/session/committee-roles";
import { approvedList, metadata, publicList } from "./archive-contracts";
import { RECORD_TYPES, type RecordSort, type RecordType } from "./model";

const anonymous = createApiClient();
export { idSchema, metadata, publicList } from "./archive-contracts";

type ListRecord = z.infer<typeof publicList>[number];
type PublishedText = Pick<ListRecord, "content" | "notes" | "honorific">;
export type ArchiveRecord = ListRecord & { indexedText?: PublishedText };

export type { RecordType };

export function belongsToList(record: z.infer<typeof metadata>, type: RecordType) {
  return record.type === type && record.status === "approved";
}

export function recordListPath(type: RecordType) {
  return `/api/records?type=${type}&status=approved`;
}

export function useReadSession() {
  const { snapshot, request } = useSession();
  const signedIn = snapshot.status === "authenticated";
  const scopedRequest: ApiClient["request"] = (path, schema, init) => {
    if (signedIn) {
      if (!request) throw new Error("当前登录状态不可用");
      return request(path, schema, init);
    }
    return anonymous.request(path, schema, init);
  };
  return {
    ready: snapshot.status !== "restoring",
    signedIn,
    level: snapshot.identity
      ? effectiveContentAccessLevel(snapshot.identity)
      : 0,
    scopedRequest,
    key: ["archive", snapshot.identity?.id ?? null, snapshot.epoch] as const,
  };
}

export type ReadSession = ReturnType<typeof useReadSession>;
async function readCategory(
  session: ReadSession, type: RecordType, signal: AbortSignal, indexText: boolean,
) {
  const path = recordListPath(type);
  const publicRows = anonymous.request(path, publicList, { signal }).then((rows) =>
    rows.filter((row) => belongsToList(row, type) && row.access_level === 0));
  if (!session.signedIn) {
    return { records: await publicRows, verify: [] as ArchiveRecord[] };
  }

  // An author/reviewer may receive a draft even for an approved parent. Attached
  // text is only compared to the public excerpt, never copied into cache or UI.
  const authorized: Promise<ListRecord[]> = indexText
    ? session.scopedRequest(path, publicList, { signal })
    : session.scopedRequest(path, approvedList, { signal });
  const [visible, previews] = await Promise.all([authorized, publicRows]);
  const byId = new Map(previews.map((record) => [record.id, record]));
  const records: ArchiveRecord[] = [];
  const verify: ArchiveRecord[] = [];
  for (const candidate of visible) {
    if (!belongsToList(candidate, type) || candidate.access_level > session.level) continue;
    const row: ArchiveRecord = metadata.parse(candidate);
    const excerpt = row.access_level === 0 ? byId.get(row.id) : undefined;
    if (excerpt) {
      row.content = excerpt.content;
      row.honorific = excerpt.honorific;
      row.notes = excerpt.notes;
    }
    if (indexText && (!excerpt || candidate.content !== excerpt.content ||
      candidate.honorific !== excerpt.honorific || candidate.notes !== excerpt.notes)) {
      verify.push(row);
    }
    records.push(row);
  }
  return { records, verify };
}

/** Only an explicit full-text operation may fetch additional published versions.
 * Limit concurrency across all categories, not per category. Never stream a
 * partial index or convert an authorization/read failure to a successful list. */
async function readArchive(
  session: ReadSession, types: readonly RecordType[], signal: AbortSignal, indexText: boolean,
): Promise<ArchiveRecord[]> {
  const groups = await Promise.all(types.map((type) => readCategory(session, type, signal, indexText)));
  const pending = groups.flatMap((group) => group.verify);
  if (signal.aborted) throw new DOMException("读取已取消", "AbortError");
  if (!pending.length) return groups.flatMap((group) => group.records);
  // Only a signed-in search or explicit alternative sort can need protected
  // reading versions; the public date view never imports the detail reader.
  const { publishedVersions, defaultVersion } = await import("./record-detail-data");
  const unavailable = new Set<number>();
  let cursor = 0;
  let failed = false;
  const verify = async () => {
    while (!failed && !signal.aborted) {
      const record = pending[cursor++];
      if (!record) return;
      try {
        const version = defaultVersion(await publishedVersions(session, record, signal));
        if (!version) {
          unavailable.add(record.id);
          continue;
        }
        record.indexedText = {
          content: version.body, honorific: version.commentary, notes: version.notes,
        };
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, pending.length) }, verify));
  if (signal.aborted) throw new DOMException("读取已取消", "AbortError");
  return groups.flatMap((group) => group.records).filter((row) => !unavailable.has(row.id));
}

export function useArchiveCatalogue(enabled = true, refreshOnMount = false) {
  const session = useReadSession();
  return useQuery({
    queryKey: [...session.key, refreshOnMount ? "search-catalogue" : "catalogue"],
    enabled: enabled && session.ready,
    refetchOnMount: refreshOnMount ? "always" : false,
    gcTime: 0,
    networkMode: "always",
    queryFn: ({ signal }) => readArchive(session, RECORD_TYPES, signal, true),
  });
}

export function useArchiveView(type: RecordType | undefined, sort: RecordSort) {
  const session = useReadSession();
  return useQuery({
    queryKey: [...session.key, "list", type, sort],
    enabled: session.ready && !!type,
    gcTime: 0,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      if (!type) throw new Error("请输入有效史事分类");
      const [records, characters] = await Promise.all([
        readArchive(session, [type], signal, sort !== "date"),
        sort === "characters"
          ? import("./archive-people-data").then(({ readPeople }) => readPeople(session, signal))
          : Promise.resolve([]),
      ]);
      return { records, characters };
    },
  });
}

export function currentResult<T>(result: UseQueryResult<T>) {
  // A successful query remains successful during background refreshes, so
  // keeping it avoids loading flashes while a failed request still clears it.
  return result.isSuccess ? result.data : undefined;
}
