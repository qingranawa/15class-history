import * as oidc from "openid-client";
import { jsonResponse } from "../utils.js";
import {
  completeVerifiedAuthentication,
  requireRecentAuthentication,
} from "./session-policy.js";
import {
  getAuthTransaction,
  createAuthTransaction,
  consumeAuthTransaction,
} from "./transactions.js";
import {
  isUnifiedAuthEnabled,
  sameOriginMutation,
  readInteractiveSession,
} from "./session-store.js";
import { recordSecurityEvent } from "./security-events.js";
import {
  keyConfigured,
  randomHex,
  digest,
  seal,
  open,
  nowSeconds,
  failure,
} from "./factor-primitives.js";

const origin = "https://history.qingran.vip";
function providerSettings(env, provider) {
  if (!keyConfigured(env)) return null;
  const cfg = (kind, issuer) => {
    const id = env["AUTH_SOCIAL_" + kind + "_CLIENT_ID"],
      secret = env["AUTH_SOCIAL_" + kind + "_CLIENT_SECRET"];
    return env["AUTH_SOCIAL_" + kind + "_ENABLED"] === "true" &&
      typeof id === "string" &&
      id &&
      typeof secret === "string" &&
      secret
      ? { id, secret, issuer }
      : null;
  };
  if (provider === "google")
    return cfg("GOOGLE", "https://accounts.google.com");
  if (provider === "microsoft") {
    const tenant = env.AUTH_SOCIAL_MICROSOFT_TENANT_ID;
    return /^[0-9a-f-]{36}$/i.test(tenant || "")
      ? cfg(
          "MICROSOFT",
          "https://login.microsoftonline.com/" + tenant + "/v2.0",
        )
      : null;
  }
  if (provider === "github") return cfg("GITHUB", "https://github.com");
  if (provider === "apple") return cfg("APPLE", "https://appleid.apple.com");
  return null;
}
export const availableSocialProviders = (env) =>
  ["apple", "google", "microsoft", "github"].filter((provider) =>
    providerSettings(env, provider),
  );
async function configuration(env, provider) {
  const settings = providerSettings(env, provider);
  if (!settings) return null;
  if (provider === "github")
    return new oidc.Configuration(
      {
        issuer: settings.issuer,
        authorization_endpoint: "https://github.com/login/oauth/authorize",
        token_endpoint: "https://github.com/login/oauth/access_token",
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
      },
      settings.id,
      settings.secret,
      oidc.ClientSecretPost(settings.secret),
    );
  return oidc.discovery(
    new URL(settings.issuer),
    settings.id,
    settings.secret,
    oidc.ClientSecretPost(settings.secret),
    { execute: [oidc.enableNonRepudiationChecks] },
  );
}
const unauth = () => failure("第三方认证失败或已过期", 401, "SOCIAL_INVALID");
const cookieName = "__Host-history-social-flow";
const finishCookie = "__Host-history-social-finish";
function cookie(request, name = cookieName) {
  const matches = (request.headers.get("Cookie") || "")
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x.startsWith(name + "="));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : "";
}
async function start(request, env, provider) {
  if (new URL(request.url).origin !== origin)
    return failure("请使用正式站点", 403, "SOCIAL_ORIGIN");
  const config = await configuration(env, provider);
  if (!config) return failure("第三方认证尚未配置", 403, "NOT_CONFIGURED");
  const intent = new URL(request.url).searchParams.get("intent") || "sign_in";
  if (!["sign_in", "link"].includes(intent)) return failure("无效绑定模式");
  let userId = null,
    sessionId = null;
  if (intent === "link") {
    const auth = await requireRecentAuthentication(
      request,
      env,
      "credential_change",
    );
    if (auth.error)
      return failure(auth.error, auth.status || 401, "REAUTH_REQUIRED");
    userId = auth.user.id;
    sessionId = auth.session.id;
  }
  const usePKCE =
    provider !== "apple" || config.serverMetadata().supportsPKCE("S256");
  const flow = randomHex(),
    verifier = usePKCE ? oidc.randomPKCECodeVerifier() : null,
    nonce = oidc.randomNonce();
  const result = await createAuthTransaction(env, {
    userId,
    sessionId,
    purpose: "social_" + intent,
    method: "social",
    metadata: {
      provider,
      verifier: verifier
        ? await seal(env, "social-verifier:" + provider, verifier)
        : null,
      nonce,
      flowHash: await digest(env, "social-flow", flow),
    },
    expiresInSeconds: 300,
  });
  const redirect = origin + "/api/auth/social/" + provider + "/callback";
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirect,
    response_type: "code",
    scope: provider === "github" ? "read:user" : "openid",
    ...(verifier
      ? {
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
        }
      : {}),
    ...(provider === "apple"
      ? { response_mode: "form_post", scope: "name email" }
      : {}),
    state: result.transactionId,
    ...(provider === "github" ? {} : { nonce }),
  });
  return new Response(null, {
    status: 303,
    headers: {
      Location: url.href,
      "Cache-Control": "no-store",
      "Set-Cookie":
        cookieName +
        "=" +
        flow +
        "; Path=/; Secure; HttpOnly; SameSite=" +
        (provider === "apple" ? "None" : "Lax") +
        "; Max-Age=300",
    },
  });
}

async function callback(request, env, provider) {
  const url = new URL(request.url);
  if (url.origin !== origin) return unauth();
  const cfg = providerSettings(env, provider);
  if (!cfg) return failure("第三方认证尚未配置", 403, "NOT_CONFIGURED");
  if (provider === "apple") {
    if (
      request.method !== "POST" ||
      request.headers.get("Origin") !== "https://appleid.apple.com"
    )
      return unauth();
    const type = request.headers.get("Content-Type") || "";
    if (!type.startsWith("application/x-www-form-urlencoded")) return unauth();
    const data = await request.formData();
    for (const key of ["state", "code", "error"]) {
      const value = data.get(key);
      if (typeof value === "string" && value.length < 8192)
        url.searchParams.set(key, value);
    }
  } else if (request.method !== "GET") return unauth();
  const transactionId = url.searchParams.get("state"),
    flow = cookie(request);
  if (
    !transactionId ||
    transactionId.length > 200 ||
    !flow ||
    !url.searchParams.get("code")
  )
    return unauth();
  const row = await env.DB.prepare(
    "SELECT id,user_id,session_id,purpose FROM auth_transactions WHERE id=? AND method='social' AND consumed_at IS NULL AND expires_at>?",
  )
    .bind(transactionId, nowSeconds())
    .first();
  if (!row || !["social_sign_in", "social_link"].includes(row.purpose))
    return unauth();
  const input = {
    transactionId,
    userId: row.user_id ?? undefined,
    sessionId: row.session_id ?? undefined,
    purpose: row.purpose,
    method: "social",
  };
  const tx = await getAuthTransaction(env, input);
  if (
    !tx ||
    tx.metadata?.provider !== provider ||
    tx.metadata?.flowHash !== (await digest(env, "social-flow", flow))
  )
    return unauth();
  // Atomically claim the login or link transaction before exchanging the code.
  if (!(await consumeAuthTransaction(env, input))) return unauth();
  let issuer = cfg.issuer,
    subject;
  try {
    const config = await configuration(env, provider);
    const tokens = await oidc.authorizationCodeGrant(config, url, {
      ...(tx.metadata.verifier
        ? {
            pkceCodeVerifier: await open(
              env,
              "social-verifier:" + provider,
              tx.metadata.verifier,
            ),
          }
        : {}),
      expectedState: transactionId,
      ...(provider === "github"
        ? {}
        : { expectedNonce: tx.metadata.nonce, idTokenExpected: true }),
    });
    if (provider === "github") {
      const result = await oidc.fetchProtectedResource(
        config,
        tokens.access_token,
        new URL("https://api.github.com/user"),
        "GET",
        undefined,
        new Headers({
          "User-Agent": "15class-history-auth",
          Accept: "application/vnd.github+json",
        }),
      );
      if (!result.ok) return unauth();
      const user = await result.json();
      if (!Number.isSafeInteger(user.id) || user.id <= 0) return unauth();
      subject = String(user.id);
    } else {
      const claims = tokens.claims();
      if (
        !claims ||
        claims.iss !== issuer ||
        typeof claims.sub !== "string" ||
        !claims.sub
      )
        return unauth();
      subject = claims.sub;
    }
  } catch {
    return unauth();
  }
  const finish = await createAuthTransaction(env, {
    userId: row.user_id ?? undefined,
    sessionId: row.session_id ?? undefined,
    purpose: row.purpose + "_finish",
    method: "social",
    metadata: { provider, issuer, subject, flowHash: tx.metadata.flowHash },
    expiresInSeconds: 120,
  });
  // No provider identity is attached and no account session issued from a
  // cross-site callback. A browser-bound same-origin confirmation is required.
  return new Response(null, {
    status: 303,
    headers: {
      Location: origin + "/api/auth/social/finish",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Set-Cookie":
        finishCookie +
        "=" +
        finish.transactionId +
        "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=120",
    },
  });
}

async function finish(request, env) {
  if (new URL(request.url).origin !== origin) return unauth();
  const transactionId = cookie(request, finishCookie),
    flow = cookie(request);
  if (!/^[a-f0-9-]{36}$/.test(transactionId) || !/^[a-f0-9]{64}$/.test(flow))
    return unauth();
  const row = await env.DB.prepare(
    "SELECT id,user_id,session_id,purpose FROM auth_transactions WHERE id=? AND method='social' AND consumed_at IS NULL AND expires_at>?",
  )
    .bind(transactionId, nowSeconds())
    .first();
  if (
    !row ||
    !["social_link_finish", "social_sign_in_finish"].includes(row.purpose)
  )
    return unauth();
  const input = {
    transactionId,
    userId: row.user_id ?? undefined,
    sessionId: row.session_id ?? undefined,
    purpose: row.purpose,
    method: "social",
  };
  const tx = await getAuthTransaction(env, input);
  if (!tx || tx.metadata?.flowHash !== (await digest(env, "social-flow", flow)))
    return unauth();
  if (request.method === "GET")
    return new Response(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>确认第三方认证</title><main><h1>确认第三方认证</h1><p>请确认继续完成账户认证。</p><form action="/api/auth/social/finish" method="post"><button type="submit">确认继续</button></form><a href="/account">取消</a></main></html>',
      {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy":
            "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  if (request.method !== "POST" || request.headers.get("Origin") !== origin)
    return unauth();
  if (row.purpose === "social_link_finish") {
    const auth = await requireRecentAuthentication(
      request,
      env,
      "credential_change",
    );
    if (
      auth.error ||
      auth.user.id !== row.user_id ||
      auth.session.id !== row.session_id
    )
      return unauth();
  }
  if (!(await consumeAuthTransaction(env, input))) return unauth();
  const { provider, issuer, subject } = tx.metadata;
  if (!providerSettings(env, provider)) return unauth();
  if (row.purpose === "social_link_finish") {
    const linked = await env.DB.prepare(
      "SELECT user_id FROM auth_social_accounts WHERE issuer=? AND subject=?",
    )
      .bind(issuer, subject)
      .first();
    if (linked && linked.user_id !== row.user_id)
      return failure("该第三方账户已绑定", 409, "IDENTITY_CONFLICT");
    try {
      const inserted = await env.DB.prepare(
        "INSERT INTO auth_social_accounts(id,user_id,provider,issuer,subject,display_label,linked_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(issuer,subject) DO UPDATE SET revoked_at=NULL,linked_at=excluded.linked_at WHERE auth_social_accounts.user_id=excluded.user_id RETURNING user_id",
      )
        .bind(
          randomHex(16),
          row.user_id,
          provider,
          issuer,
          subject,
          provider,
          nowSeconds(),
        )
        .first();
      if (inserted?.user_id !== row.user_id)
        return failure("该第三方账户已绑定", 409, "IDENTITY_CONFLICT");
    } catch {
      return failure("无法绑定该账户", 409, "IDENTITY_CONFLICT");
    }
    await recordSecurityEvent(env, {
      userId: row.user_id,
      type: "social_linked",
      sessionId: row.session_id,
      method: "social",
    });
    return new Response(null, {
      status: 303,
      headers: {
        Location: origin + "/account?tab=security",
        "Cache-Control": "no-store",
        "Set-Cookie":
          cookieName + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
      },
    });
  }
  const linked = await env.DB.prepare(
    "SELECT id,user_id FROM auth_social_accounts WHERE issuer=? AND subject=? AND revoked_at IS NULL",
  )
    .bind(issuer, subject)
    .first();
  if (!linked) return unauth();
  const result = await completeVerifiedAuthentication(env, request, {
    userId: linked.user_id,
    method: "social",
    verifiedAt: nowSeconds(),
    userVerified: false,
    transactionId,
    purpose: "login",
  });
  await env.DB.prepare(
    "UPDATE auth_social_accounts SET last_used_at=? WHERE id=? AND revoked_at IS NULL",
  )
    .bind(nowSeconds(), linked.id)
    .run();
  if (result.status !== 200) return result;
  const payload = await result.clone().json();
  if (payload.status !== "authenticated") return result;
  const headers = new Headers(result.headers);
  headers.set("Location", origin + "/account?auth_return=social");
  headers.append(
    "Set-Cookie",
    finishCookie + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
  );
  headers.append(
    "Set-Cookie",
    cookieName + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
  );
  return new Response(null, { status: 303, headers });
}
async function list(request, env) {
  const auth = await readInteractiveSession(request, env);
  if (!auth) return failure("请先登录", 401, "UNAUTHENTICATED");
  const result = await env.DB.prepare(
    "SELECT id,provider,display_label AS displayLabel,linked_at AS linkedAt,last_used_at AS lastUsedAt FROM auth_social_accounts WHERE user_id=? AND revoked_at IS NULL ORDER BY linked_at",
  )
    .bind(auth.user.id)
    .all();
  return jsonResponse({ items: result.results });
}
async function unlink(request, env, id) {
  const auth = await requireRecentAuthentication(
    request,
    env,
    "credential_change",
  );
  if (auth.error)
    return failure(auth.error, auth.status || 401, "REAUTH_REQUIRED");
  const result = await env.DB.prepare(
    "UPDATE auth_social_accounts SET revoked_at=? WHERE user_id=? AND id=? AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM users WHERE id=? AND password_hash IS NOT NULL AND password_hash<>'') RETURNING id",
  )
    .bind(nowSeconds(), auth.user.id, id, auth.user.id)
    .first();
  if (result?.id !== id) return failure("无法解除绑定", 409, "UNLINK_CONFLICT");
  await recordSecurityEvent(env, {
    userId: auth.user.id,
    type: "social_unlinked",
    sessionId: auth.session.id,
    method: "social",
  });
  return jsonResponse({ ok: true });
}
export async function handleAuthSocial(request, env, path) {
  if (!isUnifiedAuthEnabled(env))
    return failure("第三方认证尚未启用", 403, "NOT_CONFIGURED");
  const appleCallback =
    path === "/api/auth/social/apple/callback" && request.method === "POST";
  if (!appleCallback && !sameOriginMutation(request)) return unauth();
  if (path === "/api/auth/social/finish") return finish(request, env);
  if (path === "/api/auth/social/accounts" && request.method === "GET")
    return list(request, env);
  const account = path.match(/^\/api\/auth\/social\/accounts\/([a-f0-9]{32})$/);
  if (account && request.method === "DELETE")
    return unlink(request, env, account[1]);
  const route = path.match(
    /^\/api\/auth\/social\/(apple|google|microsoft|github)\/(start|callback)$/,
  );
  if (
    route &&
    (request.method === "GET" ||
      (route[1] === "apple" &&
        route[2] === "callback" &&
        request.method === "POST"))
  )
    return route[2] === "start"
      ? start(request, env, route[1])
      : callback(request, env, route[1]);
  return failure("未找到认证接口", 404, "NOT_FOUND");
}
