import {
  dispatchSecurityNotices,
  maintainSecurityNotices,
  securityNoticeAvailable,
} from "./auth/security-notices.js";
import { handlePasskeyRoute } from "./auth/passkeys.js";
import { handleAuthFactors } from "./auth/factors.js";
import { handleAuthEmail } from "./auth/email.js";
import { handleAuthSocial } from "./auth/social.js";
import { handleSessionRoutes } from "./auth/session-routes.js";
// ===================== 15class-history Worker 入口 =====================
import {
  handleCORS,
  errorResponse,
  jsonResponse,
  applyCorsHeaders,
  resolveCorsOrigin,
} from "./utils.js";
import {
  handleLogin,
  handleRegister,
  handleChangePassword,
  handleMe,
  handleActivate,
  handleActivateRosterIdentity,
  handleUnbindRosterIdentity,
  handleGetRosterIdentity,
} from "./routes/auth.js";
import {
  handleRecruitmentRoute,
  runScheduledRecruitmentRetention,
  reconcileRecruitmentMailEvent,
} from "./routes/recruitment.js";
import { handleRecordsRoute } from "./routes/records.js";
import { handleEditorialRoute } from "./routes/editorial.js";
import { handleCharactersRoute } from "./routes/characters.js";
import { handleMaterialsRoute } from "./routes/materials.js";
import { handleUsersRoute } from "./routes/users.js";
import { handleRosterRoute, handleUpdateAccessLevel } from "./routes/roster.js";
import { handlePublicMcp, isPublicMcpPath } from "./routes/mcp-public-oauth.js";
import { handleMcpDevice } from "./routes/mcp-device.js";
import {
  handlePublications,
  runScheduledPublications,
} from "./routes/publications.js";
import {
  handleRecordComments,
  runScheduledCommentRetention,
} from "./routes/record-comments.js";
import {
  handleRights,
  maintenance as maintainRightsRetention,
} from "./routes/rights.js";
import {
  handlePluginCredentials,
  handleRevokeSession,
} from "./routes/plugin-credentials.js";

export default {
  // Deployment-scoped daily retention tick. Each subsystem must have its own
  // approved policy and opt-in. A cron trigger never grants intake or publishing
  // authorization by itself. Pages also exposes restricted manual maintenance.
  async scheduled(_controller, env, ctx) {
    if (env.RECRUITMENT_RETENTION_APPROVED === "true")
      ctx.waitUntil(runScheduledRecruitmentRetention(env));
    if (env.RIGHTS_RETENTION_APPROVED === "true")
      ctx.waitUntil(maintainRightsRetention(env));
    if (env.RECORD_COMMENTS_RETENTION_APPROVED === "true")
      ctx.waitUntil(runScheduledCommentRetention(env));
    if (env.PUBLICATIONS_SCHEDULER_ENABLED === "true")
      ctx.waitUntil(runScheduledPublications(env));
    if (env.AUTH_SECURITY_NOTICE_MAINTENANCE_APPROVED === "true")
      ctx.waitUntil(
        maintainSecurityNotices(env).catch(() => {
          console.warn("Security notice maintenance unavailable");
        }),
      );
    if (securityNoticeAvailable(env))
      ctx.waitUntil(
        dispatchSecurityNotices(env).catch(() => {
          console.warn("Security notice dispatch unavailable");
        }),
      );
  },
  // Optional trusted Email Sending event subscription; this handler has no HTTP route.
  async queue(batch, env) {
    // Unknown bindings must not silently consume another subsystem's queue.
    if (
      !env.RECRUITMENT_MAIL_EVENTS_QUEUE ||
      batch.queue !== env.RECRUITMENT_MAIL_EVENTS_QUEUE
    ) {
      for (const message of batch.messages) message.retry();
      return;
    }
    for (const message of batch.messages) {
      try {
        const result = await reconcileRecruitmentMailEvent(
          env,
          batch.queue,
          message.body,
        );
        if (result === "retry") message.retry();
        else message.ack();
      } catch {
        message.retry();
      }
    }
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const origin = resolveCorsOrigin(request, env);

    if (isPublicMcpPath(path)) return handlePublicMcp(request, env, path);

    // CORS 预检
    if (method === "OPTIONS") return handleCORS(request, env);

    // API 路由
    let response;
    try {
      if (
        path === "/api/record-comments" ||
        path.startsWith("/api/record-comments/")
      ) {
        response = await handleRecordComments(request, env, path);
      } else if (
        /^\/api\/(?:announcements|committee-documents|publications)(?:\/|$)/.test(
          path,
        )
      ) {
        response = await handlePublications(request, env, path);
      } else if (path === "/api/rights" || path.startsWith("/api/rights/")) {
        response = await handleRights(request, env, path);
      } else if (
        path === "/api/recruitment" ||
        path.startsWith("/api/recruitment/")
      ) {
        response = await handleRecruitmentRoute(request, env, path);
      } else if (path.startsWith("/api/mcp/device/")) {
        response = await handleMcpDevice(request, env, path);
      } else if (
        path === "/api/plugin-credentials" ||
        path.startsWith("/api/plugin-credentials/")
      ) {
        response = await handlePluginCredentials(request, env, path);
      } else if (
        path === "/api/auth/passkeys" ||
        path.startsWith("/api/auth/passkeys/")
      ) {
        response = await handlePasskeyRoute(request, env);
      } else if (path.startsWith("/api/auth/mfa/")) {
        response = await handleAuthFactors(request, env, path);
      } else if (path.startsWith("/api/auth/email/")) {
        response = await handleAuthEmail(request, env, path, ctx);
      } else if (path.startsWith("/api/auth/social/")) {
        response = await handleAuthSocial(request, env, path);
      } else if (
        /^\/api\/auth\/(?:capabilities|security-events|security|sessions|reauth|trusted-devices|recent-verification)(?:\/|$)/.test(
          path,
        )
      ) {
        response = await handleSessionRoutes(request, env, path);
      } else if (path === "/api/auth/revoke-session" && method === "POST") {
        response = await handleRevokeSession(request, env);
      } else if (path === "/api/auth/login" && method === "POST") {
        response = await handleLogin(request, env);
      } else if (path === "/api/auth/register" && method === "POST") {
        response = await handleRegister(request, env);
      } else if (path === "/api/auth/password" && method === "PUT") {
        response = await handleChangePassword(request, env);
      } else if (path === "/api/auth/me" && method === "GET") {
        response = await handleMe(request, env);
      } else if (path === "/api/auth/activate" && method === "POST") {
        response = await handleActivate(request, env);
      } else if (path === "/api/auth/roster/activate" && method === "POST") {
        response = await handleActivateRosterIdentity(request, env);
      } else if (path === "/api/auth/roster/unbind" && method === "POST") {
        response = await handleUnbindRosterIdentity(request, env);
      } else if (path === "/api/auth/roster/identity" && method === "GET") {
        response = await handleGetRosterIdentity(request, env);
      } else if (
        path.startsWith("/api/committee-history") ||
        path.startsWith("/api/biographies") ||
        path.startsWith("/api/topics") ||
        path.startsWith("/api/timeline") ||
        path.startsWith("/api/commemorations") ||
        /^\/api\/(?:records\/\d+\/(?:versions|relations|default-version)|record-versions\/\d+(?:\/governance(?:\/[a-f0-9-]{36}\/(?:review|follow-up))?)?|relations\/\d+)$/.test(
          path,
        )
      ) {
        response = await handleEditorialRoute(request, env, path);
      } else if (path.startsWith("/api/roster")) {
        response = await handleRosterRoute(request, env, path);
      } else if (
        path.startsWith("/api/users") &&
        /\/access-level$/.test(path) &&
        method === "PUT"
      ) {
        const accessMatch = path.match(/^\/api\/users\/(\d+)\/access-level$/);
        response = accessMatch
          ? await handleUpdateAccessLevel(request, env, Number(accessMatch[1]))
          : errorResponse("路由不存在", 404);
      } else if (path.startsWith("/api/records")) {
        response = await handleRecordsRoute(request, env, path);
      } else if (path.startsWith("/api/characters")) {
        response = await handleCharactersRoute(request, env, path);
      } else if (path.startsWith("/api/materials")) {
        response = await handleMaterialsRoute(request, env, path);
      } else if (
        path.startsWith("/api/users") ||
        path.startsWith("/api/logs") ||
        path.startsWith("/api/config")
      ) {
        response = await handleUsersRoute(request, env, path);
      } else if (path === "/api/health") {
        response = jsonResponse({
          status: "ok",
          timestamp: new Date().toISOString(),
        });
      } else {
        response = errorResponse("API 路由不存在", 404);
      }
    } catch (err) {
      console.error("Worker error:", err);
      response = errorResponse("服务器内部错误", 500);
    }

    // 附加 CORS 头
    const headers = new Headers(response.headers);
    applyCorsHeaders(headers, origin);

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
