import { captureRecentContext, recentGrantsEnabled } from "./recent-grants.js";
const now = () => Math.floor(Date.now() / 1000);
const MAX_LIFETIME = 10 * 60;
const parse = (row) =>
  row ? { ...row, metadata: JSON.parse(row.metadata) } : null;

export async function createAuthTransaction(env, input) {
  const {
    userId = null,
    sessionId = null,
    purpose,
    method,
    challenge = null,
    metadata = {},
    expiresInSeconds = 300,
  } = input;
  if (
    !purpose ||
    !method ||
    !Number.isInteger(expiresInSeconds) ||
    expiresInSeconds < 1 ||
    expiresInSeconds > MAX_LIFETIME
  )
    throw new Error("Invalid auth transaction");
  // Bind each new reauthentication challenge to the current account/session
  // generation when the guarded optional stage is active. Pending factors
  // carry their original snapshot; they never recapture a newer grant.
  let boundMetadata = metadata;
  if (
    sessionId &&
    userId &&
    ["reauth", "voluntary_reauth"].includes(purpose) &&
    method !== "factor" &&
    (await recentGrantsEnabled(env))
  ) {
    const recentContext = await captureRecentContext(env, userId, sessionId);
    if (!recentContext)
      throw new Error("Recent authentication state unavailable");
    boundMetadata = { ...metadata, recentContext };
  }
  const transactionId = crypto.randomUUID();
  const createdAt = now();
  const expiresAt = createdAt + expiresInSeconds;
  await env.DB.prepare(
    `INSERT INTO auth_transactions (id,user_id,session_id,purpose,method,challenge,metadata,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)`,
  )
    .bind(
      transactionId,
      userId,
      sessionId,
      purpose,
      method,
      challenge,
      JSON.stringify(boundMetadata),
      createdAt,
      expiresAt,
    )
    .run();
  return { transactionId, expiresAt };
}
export async function getAuthTransaction(
  env,
  { transactionId, userId = null, sessionId = null, purpose, method },
) {
  if (!transactionId || !purpose || !method) return null;
  return parse(
    await env.DB.prepare(
      `SELECT * FROM auth_transactions WHERE id=? AND user_id IS ? AND session_id IS ? AND purpose=? AND method=? AND expires_at>? AND consumed_at IS NULL`,
    )
      .bind(transactionId, userId, sessionId, purpose, method, now())
      .first(),
  );
}
export async function consumeAuthTransaction(
  env,
  { transactionId, userId = null, sessionId = null, purpose, method },
) {
  if (!transactionId || !purpose || !method) return null;
  const timestamp = now();
  return parse(
    await env.DB.prepare(
      `UPDATE auth_transactions SET consumed_at=? WHERE id=? AND user_id IS ? AND session_id IS ? AND purpose=? AND method=? AND expires_at>? AND consumed_at IS NULL RETURNING *`,
    )
      .bind(
        timestamp,
        transactionId,
        userId,
        sessionId,
        purpose,
        method,
        timestamp,
      )
      .first(),
  );
}
