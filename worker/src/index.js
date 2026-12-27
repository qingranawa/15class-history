// ===================== 15class-history Worker 入口 =====================
import { handleCORS, errorResponse, jsonResponse } from "./utils.js";
import {
  handleLogin,
  handleRegister,
  handleChangePassword,
  handleMe,
  handleActivate,
  handleActivateRosterIdentity,
  handleGetRosterIdentity,
} from "./routes/auth.js";
import { handleRecordsRoute } from "./routes/records.js";
import { handleEditorialRoute } from "./routes/editorial.js";
import { handleCharactersRoute } from "./routes/characters.js";
import { handleMaterialsRoute } from "./routes/materials.js";
import { handleUsersRoute } from "./routes/users.js";
import { handleRosterRoute, handleUpdateAccessLevel } from "./routes/roster.js";
import { handlePublicMcp, isPublicMcpPath } from "./routes/mcp-public-oauth.js";
import { handleMcpDevice } from "./routes/mcp-device.js";
import { handlePluginCredentials, handleRevokeSession } from "./routes/plugin-credentials.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const origin = env.CORS_ORIGIN || "*";

    if (isPublicMcpPath(path)) return handlePublicMcp(request, env, path);

    // CORS 预检
    if (method === "OPTIONS") return handleCORS(request, env);

    // API 路由
    let response;
    try {
      if (path.startsWith("/api/mcp/device/")) {
        response = await handleMcpDevice(request, env, path);
      } else if (
        path === "/api/plugin-credentials" ||
        path.startsWith("/api/plugin-credentials/")
      ) {
        response = await handlePluginCredentials(request, env, path);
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
      } else if (path === "/api/auth/roster/identity" && method === "GET") {
        response = await handleGetRosterIdentity(request, env);
      } else if (
        path.startsWith("/api/committee-history") ||
        path.startsWith("/api/biographies") ||
        path.startsWith("/api/topics") ||
        path.startsWith("/api/timeline") ||
        path.startsWith("/api/commemorations") ||
        /^\/api\/(?:records\/\d+\/(?:versions|relations|default-version)|record-versions\/\d+|relations\/\d+)$/.test(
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
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, If-Match, Idempotency-Key");

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
