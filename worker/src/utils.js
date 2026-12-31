// ===================== 工具函数 =====================

/** 字符串 → Base64URL（自动处理非 ASCII 字符） */
function base64UrlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/** 原始字节 → Base64URL（用于签名等二进制数据） */
function base64UrlEncodeRaw(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/** Base64URL → Uint8Array（解码为原始字节，文本需用 TextDecoder 还原） */
function base64UrlDecode(str) {
  str = str.replace(/-/g, "+").replace(/_/g, "/");
  while (str.length % 4) str += "=";
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ===================== CORS =====================
export const CORS_ALLOW_HEADERS =
  "Content-Type, Authorization, Idempotency-Key, If-Match, X-Record-Management";

export function resolveCorsOrigin(request, env) {
  const configured =
    typeof env?.CORS_ORIGIN === "string" ? env.CORS_ORIGIN.trim() : "";
  if (configured) return configured;
  const origin = request?.headers?.get("Origin") || "";
  // 本地开发未配置 CORS_ORIGIN 时，仅放行本机回环来源。
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
    return origin;
  return "";
}

export function corsHeaders(origin) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
    "Access-Control-Max-Age": "86400",
  };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

export function applyCorsHeaders(headers, origin) {
  headers.set(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, DELETE, OPTIONS",
  );
  headers.set("Access-Control-Allow-Headers", CORS_ALLOW_HEADERS);
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  else headers.delete("Access-Control-Allow-Origin");
}

export function handleCORS(request, env) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(resolveCorsOrigin(request, env)),
  });
}

// ===================== 响应助手 =====================
export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      ...extraHeaders,
    },
  });
}

export function errorResponse(message, status = 400) {
  return jsonResponse(
    {
      error: message,
      ...(message === "此操作需要近期身份确认"
        ? { code: "REAUTH_REQUIRED" }
        : {}),
    },
    status,
  );
}

export async function parseBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function getQueryParams(url) {
  const params = {};
  url.searchParams.forEach((v, k) => {
    params[k] = v;
  });
  return params;
}

// ===================== 密码哈希（PBKDF2） =====================
const PASSWORD_ITERATIONS = 600000;
const LEGACY_PASSWORD_ITERATIONS = 100000;
const passwordHex = (bytes) =>
  [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
async function derivePassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      key,
      256,
    ),
  );
}
export async function hashPassword(password, { modern = false } = {}) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = modern ? PASSWORD_ITERATIONS : LEGACY_PASSWORD_ITERATIONS;
  const hash = await derivePassword(password, salt, iterations);
  const encoded = `${passwordHex(salt)}:${passwordHex(hash)}`;
  return modern ? `pbkdf2-sha256:${iterations}:${encoded}` : encoded;
}
export function passwordHashNeedsUpgrade(stored) {
  return (
    typeof stored === "string" && /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(stored)
  );
}
export async function verifyPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  let saltHex, storedHash, iterations;
  if (passwordHashNeedsUpgrade(stored)) {
    [saltHex, storedHash] = stored.split(":");
    iterations = LEGACY_PASSWORD_ITERATIONS;
  } else {
    const match = stored.match(
      /^pbkdf2-sha256:600000:([0-9a-f]{32}):([0-9a-f]{64})$/,
    );
    if (!match) return false;
    [, saltHex, storedHash] = match;
    iterations = PASSWORD_ITERATIONS;
  }
  const salt = Uint8Array.from(saltHex.match(/.{2}/g), (x) => parseInt(x, 16));
  const derived = await derivePassword(password, salt, iterations);
  // Compare fixed-size digests without early exit.
  let difference = 0;
  const expected = Uint8Array.from(storedHash.match(/.{2}/g), (x) =>
    parseInt(x, 16),
  );
  for (let i = 0; i < derived.length; i++)
    difference |= derived[i] ^ expected[i];
  return difference === 0;
}

// ===================== JWT =====================
export async function signJWT(payload, secret) {
  const header = { alg: "HS256", typ: "JWT" };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const issuedAt = Math.floor(Date.now() / 1000);
  const encodedPayload = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: issuedAt,
      exp: issuedAt + 86400,
      sessionEpoch: Number.isInteger(payload.sessionEpoch)
        ? payload.sessionEpoch
        : 0,
    }),
  );
  const data = `${encodedHeader}.${encodedPayload}`;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  const encodedSig = base64UrlEncodeRaw(new Uint8Array(sig));
  return `${data}.${encodedSig}`;
}

export async function verifyJWT(token, secret) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [encodedHeader, encodedPayload, encodedSig] = parts;
    const data = `${encodedHeader}.${encodedPayload}`;
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const sig = base64UrlDecode(encodedSig);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sig,
      encoder.encode(data),
    );
    if (!valid) return null;
    const payloadBytes = base64UrlDecode(encodedPayload);
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    // 必须带 exp；缺省或过期一律拒绝。
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000))
      return null;
    return payload;
  } catch {
    return null;
  }
}

// ===================== 角色权限等级 =====================
export const ROLE_LEVELS = {
  user: 0,
  MaterialCollector: 1,
  DraftWriter: 2,
  Reviewer: 3,
  SupervisorGeneral: 4,
  DeputySupervisor: 4,
  Chairperson: 5,
  ExecutiveDeputyChair: 5,
};

export function hasMinRole(userRole, requiredRole) {
  return (ROLE_LEVELS[userRole] || 0) >= (ROLE_LEVELS[requiredRole] || 0);
}
