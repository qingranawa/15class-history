import {
  metadataScope,
  recentGrantsEnabled,
  readMetadataGrant,
  metadataRenameGuard,
  captureRecentContext,
  separateRenameGuard,
} from "./recent-grants.js";
import { passkeyCredentialStage, voluntaryTotpStage } from "./session-store.js";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";

const RP_ID = "history.qingran.vip";
const ORIGIN = "https://history.qingran.vip";
const PREFIX = "/api/auth/passkeys";
const MAX_CREDENTIALS = 20;
const REAUTH_PURPOSES = new Set([
  "credential_change",
  "permission_change",
  "data_delete",
  "mcp_authorization",
  "publication",
]);
const TRANSPORTS = new Set([
  "usb",
  "nfc",
  "ble",
  "internal",
  "hybrid",
  "smart-card",
  "cable",
]);

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

const fail = (status, code, error = "通行密钥操作未完成，请重试") =>
  json({ error, code }, status);
const invalid = () =>
  fail(401, "PASSKEY_VERIFICATION_FAILED", "无法完成通行密钥验证");
const now = () => Math.floor(Date.now() / 1000);

function normalizeName(value) {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 &&
    name.length <= 80 &&
    !/[\u0000-\u001f\u007f]/u.test(name)
    ? name
    : null;
}

function safeTransports(values) {
  return Array.isArray(values)
    ? [...new Set(values.filter((entry) => TRANSPORTS.has(entry)))]
    : [];
}

function parsedTransports(value) {
  try {
    return safeTransports(JSON.parse(value));
  } catch {
    return [];
  }
}

function publicItem(row) {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at ?? null,
    deviceType: row.device_type,
    backedUp: Boolean(row.backed_up),
    transports: parsedTransports(row.transports),
  };
}

function encodeBytes(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function decodeBytes(value) {
  return Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (character) => character.charCodeAt(0),
  );
}

async function readBody(request) {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 64 * 1024) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const data = JSON.parse(text + decoder.decode());
    return data && typeof data === "object" && !Array.isArray(data)
      ? data
      : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function rateLimit(env, request, action) {
  const current = now();
  const period = Math.floor(current / 600);
  await env.DB.prepare("DELETE FROM auth_rate_limits WHERE expires_at<=?")
    .bind(current)
    .run();
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const limits = [
    [`passkey:${action}:global:${period}`, 200],
    [`passkey:${action}:client:${ip}:${period}`, 30],
  ];
  for (const [key, limit] of limits) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(key),
    );
    const bucket = encodeBytes(new Uint8Array(digest));
    const result = await env.DB.prepare(
      "INSERT INTO auth_rate_limits (bucket,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<?",
    )
      .bind(bucket, current + 1200, limit)
      .run();
    if (Number(result.meta?.changes || 0) !== 1) return false;
  }
  return true;
}

function recentError(auth) {
  return fail(
    auth?.status || 401,
    "REAUTH_REQUIRED",
    auth?.error || "请重新验证身份",
  );
}

async function credentialsFor(env, userId, phase) {
  const result = await env.DB.prepare(
    `SELECT * FROM ${phase.table} WHERE user_id=? AND revoked_at IS NULL ORDER BY created_at,id`,
  )
    .bind(userId)
    .all();
  return result.results ?? [];
}

async function readUserHandle(env, userId) {
  await env.DB.prepare(
    "INSERT INTO auth_passkey_user_handles(user_id,user_handle) VALUES (?,?) ON CONFLICT(user_id) DO NOTHING",
  )
    .bind(userId, crypto.randomUUID())
    .run();
  const handle = await env.DB.prepare(
    "SELECT user_handle FROM auth_passkey_user_handles WHERE user_id=?",
  )
    .bind(userId)
    .first();
  return handle.user_handle;
}

function validTransactionId(value) {
  return typeof value === "string" && value.length >= 16 && value.length <= 128;
}

/** Handler factory binds trusted server-only services, not client-provided functions. */
export function createPasskeyHandler(services) {
  async function registrationOptions(request, env, data, actor, phase) {
    const name = normalizeName(data.name);
    if (!name) return fail(400, "INVALID_NAME", "请输入1至80字的名称");
    const existing = await credentialsFor(env, actor.user.id, phase);
    if (
      existing.length >= (actor.enrollmentTransactionId ? 1 : MAX_CREDENTIALS)
    )
      return fail(409, "PASSKEY_LIMIT");
    const handle = await readUserHandle(env, actor.user.id);
    const options = await generateRegistrationOptions({
      rpName: "十五班史记",
      rpID: RP_ID,
      userID: new TextEncoder().encode(handle),
      userName: actor.user.username,
      userDisplayName: actor.user.username,
      attestationType: "none",
      excludeCredentials: existing.map((row) => ({
        id: row.credential_id,
        transports: parsedTransports(row.transports),
      })),
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required",
      },
    });
    const transaction = await services.createAuthTransaction(env, {
      userId: actor.user.id,
      sessionId: actor.session?.id ?? null,
      purpose:
        phase.scope === "voluntary"
          ? "voluntary_passkey_register"
          : "passkey_register",
      method: "passkey",
      challenge: options.challenge,
      metadata: {
        name,
        enrollmentTransactionId: actor.enrollmentTransactionId ?? null,
      },
    });
    return json({ ...transaction, options });
  }

  async function registrationVerify(request, env, data, actor, phase) {
    if (
      !validTransactionId(data.transactionId) ||
      !data.response ||
      typeof data.response !== "object"
    )
      return invalid();
    const binding = {
      transactionId: data.transactionId,
      userId: actor.user.id,
      sessionId: actor.session?.id ?? null,
      purpose:
        phase.scope === "voluntary"
          ? "voluntary_passkey_register"
          : "passkey_register",
      method: "passkey",
    };
    const transaction = await services.getAuthTransaction(env, binding);
    if (
      !transaction ||
      !normalizeName(transaction.metadata?.name) ||
      (transaction.metadata?.enrollmentTransactionId ?? null) !==
        (actor.enrollmentTransactionId ?? null)
    )
      return invalid();
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: data.response,
        expectedChallenge: transaction.challenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: true,
      });
    } catch {
      return invalid();
    }
    if (
      !result.verified ||
      !result.registrationInfo ||
      !result.registrationInfo.userVerified
    )
      return invalid();
    if (!(await services.consumeAuthTransaction(env, binding)))
      return invalid();
    if (
      actor.enrollmentTransactionId &&
      !(await services.consumeEnrollmentAuthentication(
        request,
        env,
        actor.enrollmentTransactionId,
      ))
    )
      return invalid();
    const { credential, credentialDeviceType, credentialBackedUp } =
      result.registrationInfo;
    const id = crypto.randomUUID();
    const currentPhase = await passkeyCredentialStage(env);
    if (currentPhase.scope !== phase.scope || !currentPhase.enrollmentOpen)
      return fail(403, "PASSKEY_ENROLLMENT_PAUSED");
    const admission =
      phase.scope === "voluntary"
        ? `AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_passkeys_started' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_passkeys_enrollment' AND config_value='open') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_passkeys_decision' AND length(trim(config_value))>0) AND NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_policy_migrated' AND config_value<>'0')`
        : "";
    let inserted;
    try {
      inserted = await env.DB.prepare(
        `INSERT INTO ${phase.table} (id,user_id,credential_id,public_key,sign_count,device_type,backed_up,transports,name,created_at)
       SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM ${phase.table} WHERE user_id=? AND revoked_at IS NULL)<? ${admission}
       ON CONFLICT(credential_id) DO NOTHING RETURNING id,user_id,credential_id`,
      )
        .bind(
          id,
          actor.user.id,
          credential.id,
          encodeBytes(credential.publicKey),
          credential.counter,
          credentialDeviceType,
          Number(credentialBackedUp),
          JSON.stringify(
            safeTransports(
              credential.transports ?? data.response.response?.transports,
            ),
          ),
          transaction.metadata.name,
          now(),
          actor.user.id,
          actor.enrollmentTransactionId ? 1 : MAX_CREDENTIALS,
        )
        .all();
    } catch {
      return fail(409, "PASSKEY_ALREADY_REGISTERED_OR_LIMIT");
    }
    const rows = inserted?.results;
    if (!Array.isArray(rows))
      return fail(500, "PASSKEY_REGISTRATION_RESULT_INVALID");
    if (rows.length === 0)
      return fail(409, "PASSKEY_ALREADY_REGISTERED_OR_LIMIT");
    if (
      rows.length !== 1 ||
      rows[0]?.id !== id ||
      rows[0]?.user_id !== actor.user.id ||
      rows[0]?.credential_id !== credential.id
    )
      return fail(500, "PASSKEY_REGISTRATION_RESULT_INVALID");
    await services.recordSecurityEvent(env, {
      userId: actor.user.id,
      sessionId: actor.session?.id ?? null,
      type: "passkey_registered",
      method: "passkey",
    });
    const row = await env.DB.prepare(
      `SELECT * FROM ${phase.table} WHERE id=? AND user_id=?`,
    )
      .bind(id, actor.user.id)
      .first();
    const response = json({ ok: true, item: publicItem(row) }, 201);
    if (actor.enrollmentTransactionId)
      response.headers.append("Set-Cookie", services.clearEnrollmentCookie());
    return response;
  }

  async function authOptions(request, env, data, actor, purpose, phase) {
    const username =
      data.username === undefined
        ? null
        : typeof data.username === "string" && data.username.length <= 50
          ? data.username
          : undefined;
    if (
      username === undefined ||
      (purpose === "reauth" &&
        !REAUTH_PURPOSES.has(data.purpose) &&
        !(data.purpose === metadataScope && (await recentGrantsEnabled(env))))
    )
      return fail(400, "INVALID_AUTH_REQUEST");
    // Discoverable credentials avoid revealing whether a username exists.
    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      userVerification: "required",
      allowCredentials: [],
    });
    const transaction = await services.createAuthTransaction(env, {
      userId: actor?.user.id ?? null,
      sessionId: actor?.session.id ?? null,
      purpose: phase.scope === "voluntary" ? "voluntary_" + purpose : purpose,
      method: "passkey",
      challenge: options.challenge,
      metadata: purpose === "reauth" ? { purpose: data.purpose } : { username },
    });
    return json({ ...transaction, options });
  }

  async function authVerify(request, env, data, actor, purpose, phase) {
    if (
      !validTransactionId(data.transactionId) ||
      !data.response ||
      typeof data.response.id !== "string" ||
      data.response.id.length > 2048
    )
      return invalid();
    const binding = {
      transactionId: data.transactionId,
      userId: actor?.user.id ?? null,
      sessionId: actor?.session.id ?? null,
      purpose: phase.scope === "voluntary" ? "voluntary_" + purpose : purpose,
      method: "passkey",
    };
    const transaction = await services.getAuthTransaction(env, binding);
    if (!transaction) return invalid();
    const row = await env.DB.prepare(
      `SELECT p.*, h.user_handle,u.username FROM ${phase.table} p JOIN users u ON u.id=p.user_id
       JOIN auth_passkey_user_handles h ON h.user_id=u.id
       WHERE p.credential_id=? AND p.revoked_at IS NULL AND u.is_active=1 AND u.deleted_at IS NULL`,
    )
      .bind(data.response.id)
      .first();
    if (
      !row ||
      (actor && row.user_id !== actor.user.id) ||
      (transaction.metadata?.username &&
        row.username !== transaction.metadata.username) ||
      data.response.response?.userHandle !==
        encodeBytes(new TextEncoder().encode(row.user_handle))
    )
      return invalid();
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: data.response,
        expectedChallenge: transaction.challenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: true,
        credential: {
          id: row.credential_id,
          publicKey: decodeBytes(row.public_key),
          counter: row.sign_count,
          transports: parsedTransports(row.transports),
        },
      });
    } catch {
      return invalid();
    }
    if (
      !result.verified ||
      !result.authenticationInfo.userVerified ||
      result.authenticationInfo.credentialDeviceType !== row.device_type
    )
      return invalid();
    if (!(await services.consumeAuthTransaction(env, binding)))
      return invalid();
    const verified = result.authenticationInfo;
    const updated = await env.DB.prepare(
      `UPDATE ${phase.table} SET sign_count=?,backed_up=?,last_used_at=? WHERE id=? AND sign_count=? AND revoked_at IS NULL`,
    )
      .bind(
        verified.newCounter,
        Number(verified.credentialBackedUp),
        now(),
        row.id,
        row.sign_count,
      )
      .run();
    if (Number(updated.meta?.changes || 0) !== 1) return invalid();
    return services.completeVerifiedAuthentication(env, request, {
      userId: row.user_id,
      method: "passkey",
      verifiedAt: now(),
      userVerified: true,
      transactionId: data.transactionId,
      purpose,
      credentialId: row.id,
      credentialStage: phase.scope,
      reauthPurpose: transaction.metadata?.purpose,
      recentContext: transaction.metadata?.recentContext ?? null,
    });
  }

  return async function handle(request, env) {
    const url = new URL(request.url);
    const phase =
      url.origin === ORIGIN ? await passkeyCredentialStage(env) : null;
    if (!phase?.available || url.origin !== ORIGIN)
      return fail(
        403,
        "PASSKEY_UNAVAILABLE",
        "通行密钥暂不可用，请在正式主站操作",
      );
    const path = url.pathname.slice(PREFIX.length);
    const method = request.method;
    if (method !== "GET" && request.headers.get("Origin") !== ORIGIN)
      return fail(403, "ORIGIN_REQUIRED");
    const login = path === "/login/options" || path === "/login/verify";
    const reauth = path === "/reauth/options" || path === "/reauth/verify";
    const management =
      path === "/register/options" ||
      path === "/register/verify" ||
      /^\/[0-9a-f-]{36}$/u.test(path);
    if (method === "GET" && path === "") {
      const actor = await services.readInteractiveSession(request, env);
      if (!actor || !(await services.interactivePolicyPermits(env, actor)))
        return fail(401, "AUTH_REQUIRED");
      return json({
        items: (await credentialsFor(env, actor.user.id, phase)).map(
          publicItem,
        ),
      });
    }
    if (!(login || reauth || management)) return fail(404, "NOT_FOUND");
    const keyAction = /^\/[0-9a-f-]{36}$/u.test(path);
    if (keyAction ? !["PUT", "DELETE"].includes(method) : method !== "POST")
      return fail(405, "METHOD_NOT_ALLOWED");
    const data = method === "DELETE" ? {} : await readBody(request);
    if (!data) return fail(400, "INVALID_BODY");
    if (path.startsWith("/register/") && !phase.enrollmentOpen)
      return fail(403, "PASSKEY_ENROLLMENT_PAUSED", "当前暂停新增通行密钥");
    const enrollment =
      path.startsWith("/register/") &&
      data.enrollmentTransactionId !== undefined;
    let actor;
    let grantContext = null;
    let separateContext = null;
    if (enrollment) {
      if (phase.scope === "voluntary") return invalid();
      if (!validTransactionId(data.enrollmentTransactionId)) return invalid();
      const proof = await services.readEnrollmentAuthentication(
        request,
        env,
        data.enrollmentTransactionId,
      );
      if (!proof) return invalid();
      actor = {
        user: proof.user,
        session: null,
        enrollmentTransactionId: data.enrollmentTransactionId,
      };
    } else {
      actor = management
        ? await services.requireRecentAuthentication(
            request,
            env,
            "credential_change",
          )
        : reauth
          ? await services.readInteractiveSession(request, env)
          : null;
      if (
        management &&
        (!actor || actor.error) &&
        keyAction &&
        method === "PUT" &&
        (await recentGrantsEnabled(env))
      ) {
        const current = await services.readInteractiveSession(request, env);
        if (
          current &&
          (await services.interactivePolicyPermits(env, current))
        ) {
          grantContext = await readMetadataGrant(
            env,
            current,
            await services.getAuthenticationPolicy(env, current.user),
          );
          if (grantContext) actor = current;
        }
      }
      if (
        keyAction &&
        method === "PUT" &&
        actor &&
        !actor.error &&
        !grantContext &&
        (await recentGrantsEnabled(env))
      ) {
        separateContext = await captureRecentContext(
          env,
          actor.user.id,
          actor.session.id,
        );
        if (!separateContext) return recentError(null);
      }
      if (management && (!actor || actor.error)) return recentError(actor);
      if (
        reauth &&
        (!actor || !(await services.interactivePolicyPermits(env, actor)))
      )
        return fail(401, "AUTH_REQUIRED");
    }
    if (login || reauth) {
      if (
        !(await rateLimit(
          env,
          request,
          path.endsWith("/options") ? "options" : "verify",
        ))
      )
        return fail(429, "AUTH_RATE_LIMIT");
      const purpose = reauth ? "reauth" : "login";
      return path.endsWith("/options")
        ? authOptions(request, env, data, actor, purpose, phase)
        : authVerify(request, env, data, actor, purpose, phase);
    }
    if (path.startsWith("/register/")) {
      if (
        !(await rateLimit(
          env,
          request,
          path.endsWith("/options") ? "register-options" : "register-verify",
        ))
      )
        return fail(429, "AUTH_RATE_LIMIT");
      return path.endsWith("/options")
        ? registrationOptions(request, env, data, actor, phase)
        : registrationVerify(request, env, data, actor, phase);
    }
    const id = path.slice(1);
    if (method === "PUT") {
      const name = normalizeName(data.name);
      if (!name) return fail(400, "INVALID_NAME");
      const guard = grantContext
        ? metadataRenameGuard(grantContext, now())
        : separateContext
          ? separateRenameGuard(
              separateContext,
              now(),
              actor.session.recentAuthAssurance,
            )
          : null;
      const updated = await env.DB.prepare(
        `UPDATE ${phase.table} SET name=? WHERE id=? AND user_id=? AND revoked_at IS NULL ${guard ? "AND " + guard.sql : ""}`,
      )
        .bind(name, id, actor.user.id, ...(guard?.values ?? []))
        .run();
      if (guard && Number(updated.meta?.changes || 0) !== 1)
        return recentError(null);
      if (Number(updated.meta?.changes || 0) !== 1)
        return fail(404, "NOT_FOUND");
      await services.recordSecurityEvent(env, {
        userId: actor.user.id,
        sessionId: actor.session.id,
        type: "passkey_renamed",
        method: "passkey",
      });
    } else {
      const policyAllowsLast = await services.canRevokeAuthenticationMethod(
        env,
        actor.user.id,
        "passkey",
        0,
      );
      const allowLast =
        policyAllowsLast &&
        (phase.scope !== "voluntary" ||
          ["single", "multi"].includes(actor.session.recentAuthAssurance));
      const retainStaffAlternative =
        phase.scope === "voluntary" && (await voluntaryTotpStage(env)).active
          ? `AND (NOT EXISTS(SELECT 1 FROM users u JOIN auth_voluntary_totp t ON t.user_id=u.id AND t.revoked_at IS NULL WHERE u.id=auth_voluntary_passkeys.user_id AND u.role<>'user') OR (SELECT COUNT(*) FROM auth_voluntary_passkeys p WHERE p.user_id=auth_voluntary_passkeys.user_id AND p.revoked_at IS NULL)>1)`
          : "";
      const revoke = env.DB.prepare(
        `UPDATE ${phase.table} SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL AND
         (?=1 OR (SELECT COUNT(*) FROM ${phase.table} WHERE user_id=? AND revoked_at IS NULL)>1) ${retainStaffAlternative} RETURNING id`,
      ).bind(now(), id, actor.user.id, Number(allowLast), actor.user.id);
      const result =
        phase.scope === "voluntary"
          ? (
              await env.DB.batch([
                revoke,
                env.DB.prepare(
                  "UPDATE users SET session_epoch=session_epoch+1 WHERE id=? AND changes()=1",
                ).bind(actor.user.id),
              ])
            )[0]
          : await revoke.all();
      if (result.results?.length !== 1 || result.results[0].id !== id)
        return fail(
          409,
          phase.scope === "voluntary" && !allowLast
            ? policyAllowsLast
              ? "PASSKEY_PASSWORD_CONFIRMATION_REQUIRED"
              : "PASSKEY_STRONG_ALTERNATIVE_REQUIRED"
            : "PASSKEY_REVOKE_UNAVAILABLE",
          phase.scope === "voluntary" && !allowLast
            ? policyAllowsLast
              ? "撤销最后一把通行密钥前，请使用当前密码确认身份。"
              : "需保留已登记通行密钥用于安全恢复。"
            : undefined,
        );
      await services.recordSecurityEvent(env, {
        userId: actor.user.id,
        sessionId: actor.session.id,
        type: "passkey_revoked",
        method: "passkey",
      });
    }
    return json({
      ok: true,
      ...(method === "DELETE" && phase.scope === "voluntary"
        ? { sessionRevoked: true }
        : {}),
    });
  };
}

/** Integration dispatcher; central session policy is the only session issuer. */
export async function handlePasskeyRoute(request, env) {
  const [policy, transactions, security, session] = await Promise.all([
    import("./session-policy.js"),
    import("./transactions.js"),
    import("./security-events.js"),
    import("./session-store.js"),
  ]);
  return createPasskeyHandler({
    ...policy,
    ...transactions,
    ...security,
    ...session,
  })(request, env);
}
