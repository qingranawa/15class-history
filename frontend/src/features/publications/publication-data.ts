import { z } from "zod/mini";
import { useCallback } from "react";
import { createApiClient, type ApiClient } from "@/api/client";
import { useSession } from "@/session/session-context";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { usePublicResource } from "@/features/records/public-home-data";

export type PublicationKind = "announcement" | "document";
export const kinds = z.enum(["announcement", "document"]);
export const effects = z.enum([
  "not_effective",
  "effective",
  "suspended",
  "repealed",
  "expired",
  "revised",
  "not_applicable",
]);
const status = z.enum(["published", "archived"]);
const visibility = z.enum([
  "public",
  "authenticated",
  "class_member",
  "committee",
  "explicit",
]);
const textOrNull = z.nullable(z.string());
const base = {
  id: z.string(),
  kind: kinds,
  title: z.string(),
  number: textOrNull,
  summary: z.string(),
  category_id: textOrNull,
  category_name: z.optional(textOrNull),
  issuer: z.string(),
  signatory: z.optional(textOrNull),
  issue_date: textOrNull,
  effective_from: textOrNull,
  expires_at: textOrNull,
  visibility,
  important: z.boolean(),
  pinned: z.optional(z.boolean()),
  status,
  effect_status: effects,
  publish_at: textOrNull,
  published_at: textOrNull,
  revision: z.number(),
};
export const publicationSummary = z.object(base);
const attachment = z.object({
  id: z.string(),
  filename: z.string(),
  mime: z.string(),
  size: z.number(),
});
const attachmentPayload = z.object({
  id: z.string(),
  filename: z.string(),
  mime: z.string(),
  size: z.number(),
  data_base64: z.string(),
});
const relation = z.object({
  kind: z.enum(["clause", "record", "document", "announcement"]),
  target_id: z.string(),
  relation_type: z.optional(
    z.enum([
      "references",
      "amends",
      "repeals",
      "corrects",
      "implements",
      "related",
    ]),
  ),
  label: z.optional(textOrNull),
});
export const publicationDetail = z.object({
  ...base,
  body: z.string(),
  attachments: z.array(attachment),
  relations: z.array(relation),
});
const categorySchema = z.object({
  id: z.string(),
  kind: kinds,
  name: z.string(),
  active: z.boolean(),
  revision: z.number(),
});
export const categoriesSchema = z.object({ items: z.array(categorySchema) });
export const pageSchema = z.object({
  items: z.array(publicationSummary),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
});
export const importantSchema = z.object({ items: z.array(publicationSummary) });
export const versionsSchema = z.object({
  items: z.array(
    z.object({
      version_id: z.string(),
      revision: z.number(),
      created_at: z.string(),
      action: z.string(),
      snapshot: publicationDetail,
    }),
  ),
});
export type PublicationSummary = z.infer<typeof publicationSummary>;
export type PublicationDetail = z.infer<typeof publicationDetail>;
export type PublicationAttachment = z.infer<typeof attachment>;
export type PublicationRelation = z.infer<typeof relation>;
export type PublicationVersion = z.infer<
  typeof versionsSchema
>["items"][number];
export const effectNames: Record<z.infer<typeof effects>, string> = {
  not_effective: "尚未生效",
  effective: "有效",
  suspended: "暂停执行",
  repealed: "已废止",
  expired: "已失效",
  revised: "已修订",
  not_applicable: "不涉及效力",
};
export const accessNames = {
  public: "公开",
  authenticated: "已登录可见",
  class_member: "班级成员可见",
  committee: "委员会可见",
  explicit: "指定授权可见",
} as const;
export const listRoute = (kind: PublicationKind) =>
  kind === "document" ? "/announcements/documents" : "/announcements";
export const detailRoute = (kind: PublicationKind, id: string) =>
  `${listRoute(kind)}/${encodeURIComponent(id)}`;
export const apiRoute = (kind: PublicationKind) =>
  kind === "document" ? "/api/committee-documents" : "/api/announcements";
export const validId = (kind: PublicationKind, id: string) =>
  new RegExp(
    `^${kind === "document" ? "DOC" : "ANN"}-[a-fA-F0-9-]{36}$`,
    "u",
  ).test(id);
export function displayDate(date: string | null | undefined) {
  if (!date) return "—";
  const day = date.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) ? day : "—";
}

const guest = createApiClient();
/** Use the authenticated site's request only when verified, and immediately
 * retire every result when the authorization epoch changes. */
export function usePublicationResource<T>(
  path: string,
  schema: z.ZodMiniType<T>,
  enabled = true,
) {
  const { snapshot, request } = useSession();
  const authenticated = snapshot.status === "authenticated";
  const requester = authenticated ? request : guest.request;
  const ready =
    (snapshot.status === "anonymous" || authenticated) &&
    !!requester &&
    enabled;
  const load = useCallback(
    (signal: AbortSignal) =>
      requester
        ? requester(path, schema, { signal })
        : Promise.reject(new Error("会话未就绪")),
    [path, schema, requester],
  );
  return usePublicResource(
    ready,
    `${snapshot.epoch}:${snapshot.identity?.id ?? "guest"}:${path}`,
    load,
  );
}

/** Do not put bearer credentials in a URL or delegate attachment authorization
 * to an unauthenticated browser navigation. No raw HTML or executable file is embedded. */
export async function authorizedAttachment(
  kind: PublicationKind,
  id: string,
  item: PublicationAttachment,
  signal: AbortSignal,
  request: ApiClient["request"] | null | undefined,
) {
  const capturedEpoch = appBrowserCredentials.credentialEpoch;
  const payload = await (request ?? guest.request)(
    `${apiRoute(kind)}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(item.id)}?format=base64`,
    attachmentPayload,
    { signal },
  );
  if (
    signal.aborted ||
    capturedEpoch !== appBrowserCredentials.credentialEpoch ||
    payload.id !== item.id ||
    payload.size !== item.size ||
    payload.mime !== item.mime
  )
    throw new Error("附件响应无效");
  const mime = payload.mime.toLowerCase();
  if (mime === "text/html" || mime === "application/json")
    throw new Error("附件格式无效");
  const bytes = Uint8Array.from(atob(payload.data_base64), (char) =>
    char.charCodeAt(0),
  );
  if (bytes.byteLength !== item.size) throw new Error("附件响应无效");
  if (
    mime === "application/pdf" &&
    new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-"
  )
    throw new Error("附件不是有效PDF");
  return { blob: new Blob([bytes], { type: mime }), mime };
}
