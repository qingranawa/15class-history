import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { ApiError, createApiClient } from "@/api/client";
import { idSchema, metadata, useReadSession, type ReadSession } from "./data";

const versionList = z.array(
  z.object({
    id: idSchema,
    name: z.string().check(z.minLength(1)),
    record_id: idSchema,
    status: z.string(),
    access_level: z.int().check(z.minimum(0), z.maximum(6)),
    is_default: z.union([z.boolean(), z.literal(0), z.literal(1)]),
    body: z.nullish(z.string()),
    notes: z.nullish(z.string()),
    commentary: z.nullish(z.string()),
  }),
);
// The relation endpoint can include targets that only appear in the editorial
// workspace. Drop its title, date and any attached text at the API boundary.
const relations = z.array(
  z.object({
    id: idSchema,
    target_record_id: idSchema,
    relation_type: z.string().check(z.minLength(1)),
    access_level: z.int().check(z.minimum(0), z.maximum(6)),
  }),
);
export type ArchiveVersion = z.infer<typeof versionList>[number];
export type ArchiveDetail = {
  record: z.infer<typeof metadata>;
  versions: ArchiveVersion[];
  version: ArchiveVersion;
};

const detailUnavailable = () => new ApiError(404, "史事暂不可访问");

export async function publishedVersions(
  session: ReadSession, record: z.infer<typeof metadata>, signal: AbortSignal,
) {
  const versions = await session.scopedRequest(`/api/records/${record.id}/versions`, versionList, { signal });
  // API order is sort_order then id. Filter before picking a default or
  // exposing a label, including for reviewers, editors and original authors.
  return versions.filter((version) =>
    version.record_id === record.id && version.status === "published" &&
    version.access_level >= record.access_level && version.access_level <= session.level);
}

export function defaultVersion(versions: ArchiveVersion[]) {
  return versions.find((entry) => entry.is_default) ?? versions[0];
}

async function readDetail(session: ReadSession, id: number, signal: AbortSignal): Promise<ArchiveDetail> {
  const record = await session.scopedRequest(`/api/records/${id}`, metadata, { signal });
  if (record.status !== "approved" || record.id !== id || record.access_level > session.level) {
    throw detailUnavailable();
  }
  const versions = await publishedVersions(session, record, signal);
  const version = defaultVersion(versions);
  if (!version) throw detailUnavailable();
  return { record, versions, version };
}

const readerDetailSchema = z.object({
  record: metadata,
  versions: versionList,
});
const anonymousSelectedReader = createApiClient({
  fetcher: (input, init) =>
    globalThis.fetch(input, {
      ...init,
      credentials: "omit",
      redirect: "error",
    }),
});

async function readSelectedDetail(
  session: ReadSession,
  id: number,
  signal: AbortSignal,
): Promise<ArchiveDetail> {
  // The server preserves both established read gates and returns the approved
  // record and readable published versions from one final content snapshot.
  // Keep independent client checks as defense in depth.
  const request = session.signedIn
    ? session.scopedRequest
    : anonymousSelectedReader.request;
  const { record, versions: supplied } = await request(
    `/api/records/${id}?view=reader`,
    readerDetailSchema,
    { signal },
  );
  if (
    record.status !== "approved" ||
    record.id !== id ||
    record.access_level > session.level
  )
    throw detailUnavailable();
  const versions = supplied.filter(
    (version) =>
      version.record_id === record.id &&
      version.status === "published" &&
      version.access_level >= record.access_level &&
      version.access_level <= session.level,
  );
  const version = defaultVersion(versions);
  if (!version) throw detailUnavailable();
  return { record, versions, version };
}

// Only the actually selected reader uses the combined text contract. Neighbors
// use a separate fresh, scoped title query and cannot authorize this key.
export function useSelectedRecordDetail(id: number) {
  const session = useReadSession();
  return useQuery({
    queryKey: [...session.key, "selected-reader", id],
    enabled: session.ready,
    gcTime: 0,
    networkMode: "always",
    queryFn: ({ signal }) => readSelectedDetail(session, id, signal),
  });
}

const readerTitle = z.object({
  // Reject ordinary details returned by a previous backend release, which
  // cannot prove that an accessible published reading version still exists.
  kind: z.literal("reader-title"),
  id: idSchema,
  title: z.string().check(z.minLength(1)),
  status: z.string(),
  access_level: z.int().check(z.minimum(0), z.maximum(6)),
});

export function useReaderTitle(id: number) {
  const session = useReadSession();
  return useQuery({
    queryKey: [...session.key, "reader-title", id],
    enabled: session.ready,
    gcTime: 0,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const result = await session.scopedRequest(
        `/api/records/${id}?view=reader-title`,
        readerTitle,
        { signal },
      );
      if (
        result.id !== id ||
        result.status !== "approved" ||
        result.access_level > session.level
      )
        throw detailUnavailable();
      return result.title;
    },
  });
}

async function readRelations(session: ReadSession, id: number, signal: AbortSignal) {
  const candidates = await session.scopedRequest(`/api/records/${id}/relations`, relations, { signal });
  const allowed = candidates.filter((item) =>
    item.target_record_id !== id && item.access_level <= session.level);
  const targets = [...new Set(allowed.map((item) => item.target_record_id))];
  const titles = new Map<number, string>();

  // A relation is not proof that the target is approved. Recheck each distinct
  // target, bounded across cards, without storing target bodies in this query.
  let cursor = 0;
  let failed = false;
  const readNext = async () => {
    while (!failed && !signal.aborted) {
      const target = targets[cursor++];
      if (!target) return;
      try {
        const { record } = await readDetail(session, target, signal);
        titles.set(target, record.title);
      } catch (error) {
        if (error instanceof ApiError && [403, 404].includes(error.status)) continue;
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, targets.length) }, readNext));
  if (signal.aborted) throw new DOMException("读取已取消", "AbortError");
  return allowed.flatMap((item) => {
    const title = titles.get(item.target_record_id);
    return title ? [{
      id: item.id, targetId: item.target_record_id, relation: item.relation_type, title,
    }] : [];
  });
}

// Mounted only while the source record has a readable published version.
export function useRecordRelations(id: number) {
  const session = useReadSession();
  return useQuery({
    queryKey: [...session.key, "relations", id],
    enabled: session.ready,
    gcTime: 0,
    networkMode: "always",
    queryFn: ({ signal }) => readRelations(session, id, signal),
  });
}
