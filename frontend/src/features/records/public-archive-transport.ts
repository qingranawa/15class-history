import { createApiTransport } from "../../api/transport.ts";
import { LEGACY_GRADES } from "../../app/legacy-routing.ts";

// Narrow public bootstrap transport: unlike the ordinary guest client, it must
// not send the site's cookie session while identity restoration is pending.
const anonymousPublicArchiveTransport = createApiTransport({
  fetcher: (input, init) =>
    globalThis.fetch(input, {
      ...init,
      credentials: "omit",
      redirect: "error",
    }),
});

export function requestAnonymousPublicArchivePayload(
  path: string,
  signal?: AbortSignal,
) {
  const gradePath = LEGACY_GRADES.some(
    (grade) =>
      path ===
      `/api/records?type=zhengshi&status=approved&grade=${encodeURIComponent(grade)}`,
  );
  const allowed =
    gradePath ||
    path === "/api/config/public" ||
    path === "/api/commemorations/today" ||
    /^\/api\/records\?type=(zhengshi|waishi|xishi)&status=approved$/.test(path);
  if (!allowed) throw new TypeError("仅允许不含凭据的公开班史读取");
  return anonymousPublicArchiveTransport(path, {
    method: "GET",
    ...(signal ? { signal } : {}),
  });
}
