import { useCallback } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { createApiTransport, requestGuestPayload } from "@/api/transport";
import { useSession } from "@/session/session-context";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { usePublicResource } from "@/features/records/public-home-data";
import "./important-publications.css";

const path = "/api/announcements/important?limit=5";
const siteTransport = createApiTransport({
  getAccessToken: () =>
    appBrowserCredentials.isSiteScope()
      ? appBrowserCredentials.getAccessToken()
      : null,
});
type Notice = { id: string; title: string; published_at: string | null };
function decode(payload: unknown, guest: boolean): Notice[] {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("items" in payload) ||
    !Array.isArray(payload.items)
  )
    throw new Error("公告数据无效");
  return payload.items
    .filter(
      (item): item is Notice =>
        item &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        /^ANN-[a-f0-9-]{36}$/i.test(item.id) &&
        typeof item.title === "string" &&
        (typeof item.published_at === "string" || item.published_at === null) &&
        item.kind === "announcement" &&
        item.important === true &&
        item.status === "published" &&
        (!guest || item.visibility === "public"),
    )
    .slice(0, 5);
}
export default function ImportantPublications() {
  const { snapshot } = useSession();
  const anonymous = snapshot.status === "anonymous";
  const load = useCallback(
    async (signal: AbortSignal) => {
      const response = anonymous
        ? await requestGuestPayload(path, signal)
        : await siteTransport(path, { signal });
      return decode(response.payload, anonymous);
    },
    [anonymous],
  );
  const data = usePublicResource(
    anonymous || snapshot.status === "authenticated",
    `${snapshot.epoch}:${snapshot.identity?.id ?? "guest"}:important`,
    load,
  );
  if (data.result.phase !== "ready" || !data.result.data.length) return null;
  return (
    <section
      className="publication-important-home editorial-page-grid"
      aria-label="重要公告"
    >
      <div>
        <p className="publication-kicker">NOTICE</p>
        <h2>重要公告</h2>
      </div>
      <ul>
        {data.result.data.map((item) => (
          <li key={item.id}>
            <Link to={`/announcements/${item.id}`}>{item.title}</Link>
            <time>{item.published_at?.slice(0, 10) ?? "—"}</time>
          </li>
        ))}
      </ul>
      <Button asChild variant="outline" size="sm">
        <Link to="/announcements">全部公告 →</Link>
      </Button>
    </section>
  );
}
