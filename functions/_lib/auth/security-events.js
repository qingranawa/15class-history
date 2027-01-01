import { enqueueSecurityNotice } from "./security-notices.js";
export async function recordSecurityEvent(
  env,
  { userId, type, sessionId = null, method = null },
) {
  if (
    !Number.isInteger(userId) ||
    typeof type !== "string" ||
    !/^[a-z_]{1,64}$/.test(type) ||
    (method !== null && !/^[a-z_]{1,40}$/.test(method))
  )
    throw new Error("Invalid security event");
  const eventId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO auth_security_events(id,user_id,session_id,type,method,created_at) VALUES(?,?,?,?,?,?)`,
  )
    .bind(
      eventId,
      userId,
      sessionId,
      type,
      method,
      Math.floor(Date.now() / 1000),
    )
    .run();
  try {
    await enqueueSecurityNotice(env, eventId);
  } catch {
    // Advisory delivery must not change the outcome of a security action.
  }
}
