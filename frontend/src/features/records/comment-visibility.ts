import { z } from "zod/mini";
import { createApiClient } from "@/api/client";
import type { ArchiveDetail } from "./record-detail-data";

const anonymous = createApiClient({ fetcher: (path, init) => fetch(path, { ...init, credentials: "omit" }) });
const id = z.int().check(z.positive());
const proof = z.object({ id, status: z.string(), access_level: z.number() });
const versions = z.array(
  z.extend(proof, {
    record_id: id,
    is_default: z.union([z.boolean(), z.literal(0), z.literal(1)]),
    body: z.nullish(z.string()),
    notes: z.nullish(z.string()),
    commentary: z.nullish(z.string()),
  }),
);

export async function confirmPublicComments(detail: ArchiveDetail, signal: AbortSignal): Promise<boolean> {
  const recordId = detail.record.id;
  if (detail.record.status !== "approved" || detail.record.access_level !== 0 || !detail.versions.length ||
    detail.versions.some((version) => version.status !== "published" || version.access_level !== 0)) return false;
  try {
    const path = `/api/records/${recordId}`;
    // GET /versions' anonymous Worker path joins the parent and checks it
    // is approved and accessible at Lv.0, and applies the child access/status
    // predicates in the same read. Avoid a separate parent request here.
    const options = (await anonymous.request(path + "/versions", versions, { signal }))
      .filter((version) => version.record_id === recordId && version.status === "published" && version.access_level === 0);
    const preferred = options.find((item) => item.is_default) ?? options[0];
    // Comments attach to the whole reader, including alternate tabs. A public
    // default alone is insufficient if the viewer can switch to private text.
    return !signal.aborted && preferred?.id === detail.version.id && detail.versions.every((entry) =>
      options.some((publicEntry) => publicEntry.id === entry.id && publicEntry.body === entry.body &&
        publicEntry.notes === entry.notes && publicEntry.commentary === entry.commentary));
  } catch { return false; }
}
