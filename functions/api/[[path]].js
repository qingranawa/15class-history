import { handlePasskeyRoute } from "../_lib/auth/passkeys.js";
import { handleAuthFactors } from "../_lib/auth/factors.js";
import { handleAuthEmail } from "../_lib/auth/email.js";
import { handleAuthSocial } from "../_lib/auth/social.js";
import { handleSessionRoutes } from "../_lib/auth/session-routes.js";
// ===================== 15class-history Pages Functions API 入口 =====================
// 匹配 /api/* 的所有请求
import {
  applyCorsHeaders,
  errorResponse,
  handleCORS,
  jsonResponse,
  resolveCorsOrigin,
} from "../_lib/utils.js";
import {
  handleLogin,
  handleRegister,
  handleChangePassword,
  handleMe,
  handleActivate,
  handleActivateRosterIdentity,
  handleUnbindRosterIdentity,
  handleGetRosterIdentity,
} from "../_lib/routes/auth.js";
import { handleRecruitmentRoute } from "../_lib/routes/recruitment.js";
import { handleRecordsRoute } from "../_lib/routes/records.js";
import { handleEditorialRoute } from "../_lib/routes/editorial.js";
import { handleCharactersRoute } from "../_lib/routes/characters.js";
import { handleMaterialsRoute } from "../_lib/routes/materials.js";
import { handleUsersRoute } from "../_lib/routes/users.js";
import {
  handleRosterRoute,
  handleUpdateAccessLevel,
} from "../_lib/routes/roster.js";
import {
  handlePublicMcp,
  isPublicMcpPath,
} from "../_lib/routes/mcp-public-oauth.js";
import { handleMcpDevice } from "../_lib/routes/mcp-device.js";
import { handlePublications } from "../_lib/routes/publications.js";
import { handleRecordComments } from "../_lib/routes/record-comments.js";
import { handleRights } from "../_lib/routes/rights.js";
import {
  handlePluginCredentials,
  handleRevokeSession,
} from "../_lib/routes/plugin-credentials.js";

export async function onRequest(context) {
  const { request, env, params } = context;
  const method = request.method;
  // 从 catch-all params 重建路径
  const pathParts = params.path || [];
  const path =
    "/api/" + (Array.isArray(pathParts) ? pathParts.join("/") : pathParts);
  const origin = resolveCorsOrigin(request, env);

  if (isPublicMcpPath(path)) return handlePublicMcp(request, env, path);

  // CORS 预检
  if (method === "OPTIONS") {
    return handleCORS(request, env);
  }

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
      response = await handleAuthEmail(request, env, path, context);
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
    console.error("Pages Function error:", err);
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
}
