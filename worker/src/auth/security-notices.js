// Security notices are informational only. The caller must explicitly approve a
// dedicated sender and a reliable scheduler before enabling these capabilities.
const labels = Object.freeze({
  password_changed: "密码已变更",
  password_reset: "密码已重置",
  email_changed: "验证邮箱已变更",
  passkey_registered: "通行密钥已添加",
  passkey_revoked: "通行密钥已撤销",
  totp_enabled: "动态验证码认证已启用",
  totp_disabled: "动态验证码认证已停用",
  totp_recovered: "动态验证码认证已恢复",
  recovery_code_used: "恢复代码已使用",
  recovery_codes_regenerated: "恢复代码已更新",
  social_linked: "第三方账户已关联",
  social_unlinked: "第三方账户已解除关联",
});
const now = () => Math.floor(Date.now() / 1000);
const maxAge = 86400;
const emailFormat = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function securityNoticeAvailable(env) {
  return (
    env.AUTH_SECURITY_NOTICE_ENABLED === "true" &&
    env.AUTH_SECURITY_NOTICE_DELIVERY_APPROVED === "true" &&
    env.AUTH_SECURITY_NOTICE_DISPATCH_APPROVED === "true" &&
    /^[a-f0-9]{32}$/.test(env.AUTH_SECURITY_NOTICE_DELIVERY_BATCH || "") &&
    /^[a-f0-9]{32}$/i.test(env.AUTH_SECURITY_NOTICE_ACCOUNT_ID || "") &&
    Boolean(env.AUTH_SECURITY_NOTICE_TOKEN) &&
    emailFormat.test(env.AUTH_SECURITY_NOTICE_FROM || "")
  );
}
export async function enqueueSecurityNotice(env, eventId) {
  if (!securityNoticeAvailable(env)) return;
  const event = await env.DB.prepare(
    "SELECT type FROM auth_security_events WHERE id=?",
  )
    .bind(eventId)
    .first();
  if (!event || !Object.hasOwn(labels, event.type)) return;
  const t = now();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO auth_security_notice_outbox(event_id,user_id,email_version,state,created_at,updated_at,next_attempt_at)
 SELECT s.id,s.user_id,v.version||':'||?,'pending',?,?,? FROM auth_security_events s JOIN users u ON u.id=s.user_id JOIN auth_emails e ON e.user_id=u.id JOIN auth_security_notice_email_versions v ON v.user_id=u.id
 WHERE s.id=? AND s.created_at>=? AND u.is_active=1 AND u.deleted_at IS NULL AND e.verified_at>0`,
  )
    .bind(env.AUTH_SECURITY_NOTICE_DELIVERY_BATCH, t, t, t, eventId, t - maxAge)
    .run();
}
export async function listSecurityNotices(env, userId) {
  const result = await env.DB.prepare(
    `SELECT o.event_id AS eventId,s.type AS kind,o.state AS noticeStatus,o.updated_at AS updatedAt FROM auth_security_notice_outbox o JOIN auth_security_events s ON s.id=o.event_id AND s.user_id=o.user_id WHERE o.user_id=? ORDER BY o.created_at DESC,o.event_id DESC LIMIT 100`,
  )
    .bind(userId)
    .all();
  return result.results;
}
async function sendNotice(env, recipient, kind, eventTime) {
  // This response means provider acceptance, never confirmed inbox delivery.
  try {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" +
        env.AUTH_SECURITY_NOTICE_ACCOUNT_ID +
        "/email/sending/send",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.AUTH_SECURITY_NOTICE_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to: recipient,
          from: env.AUTH_SECURITY_NOTICE_FROM,
          subject: "十五班史记 · 账户安全提醒",
          text:
            labels[kind] +
            "。\n发生时间：" +
            new Date(eventTime * 1000).toISOString() +
            "\n如非本人操作，请访问官方网站核查账户安全：https://history.qingran.vip/",
        }),
        signal: AbortSignal.timeout(10000),
      },
    );
    const result = await response.json().catch(() => null);
    if (
      response.ok &&
      result?.success === true &&
      (result.result?.queued?.includes(recipient) ||
        result.result?.delivered?.includes(recipient))
    )
      return "accepted";
    // A documented explicit refusal is safe to classify; transport errors or
    // unclear provider responses must never be automatically retried.
    if (result?.success === false && response.status === 429) return "retry";
    if (
      result?.success === false &&
      [400, 401, 403, 404, 422].includes(response.status)
    )
      return "failed";
    return "unknown";
  } catch {
    return "unknown";
  }
}
// Pure maintenance: no external delivery and no changes outside the outbox.
// Retention is independently approved; absence of a policy never deletes data.
export async function maintainSecurityNotices(env) {
  if (env.AUTH_SECURITY_NOTICE_MAINTENANCE_APPROVED !== "true") return;
  const t = now();
  await env.DB.prepare(
    "UPDATE auth_security_notice_outbox SET state='unknown',updated_at=? WHERE state='sending' AND updated_at<?",
  )
    .bind(t, t - 60)
    .run();
  if (!securityNoticeAvailable(env)) {
    await env.DB.prepare(
      "UPDATE auth_security_notice_outbox SET state='cancelled',updated_at=? WHERE state IN ('pending','retry')",
    )
      .bind(t)
      .run();
  } else {
    await env.DB.prepare(
      "UPDATE auth_security_notice_outbox SET state='cancelled',updated_at=? WHERE state IN ('pending','retry') AND (created_at<? OR length(email_version)<>65 OR substr(email_version,33,1)<>':' OR substr(email_version,34)<>?)",
    )
      .bind(t, t - maxAge, env.AUTH_SECURITY_NOTICE_DELIVERY_BATCH)
      .run();
  }
  const days = env.AUTH_SECURITY_NOTICE_RETENTION_DAYS;
  if (
    env.AUTH_SECURITY_NOTICE_RETENTION_APPROVED === "true" &&
    /^(?:[1-9]|[12][0-9]|30)$/.test(days || "")
  ) {
    await env.DB.prepare(
      "DELETE FROM auth_security_notice_outbox WHERE updated_at<? AND state IN ('accepted','failed','unknown','cancelled')",
    )
      .bind(t - Number(days) * 86400)
      .run();
  }
}
// Only the existing independent Worker scheduled hook may invoke this worker;
// no HTTP route, timer registration, or production policy is provided here.
export async function dispatchSecurityNotices(env) {
  if (!securityNoticeAvailable(env)) return;
  const t = now();
  const due = await env.DB.prepare(
    "SELECT event_id FROM auth_security_notice_outbox WHERE state IN ('pending','retry') AND attempts<3 AND next_attempt_at<=? AND created_at>=? ORDER BY created_at,event_id LIMIT 10",
  )
    .bind(t, t - maxAge)
    .all();
  for (const item of due.results) {
    const claim = await env.DB.prepare(
      "UPDATE auth_security_notice_outbox SET state='sending',attempts=attempts+1,updated_at=? WHERE event_id=? AND state IN ('pending','retry') AND attempts<3 AND next_attempt_at<=? AND created_at>=?",
    )
      .bind(t, item.event_id, t, t - maxAge)
      .run();
    if (claim.meta.changes !== 1) continue;
    // Re-read current mailbox only for the claimed event; the outbox contains
    // no address. Deleted, inactive, revoked or changed recipients are cancelled.
    const row = await env.DB.prepare(
      `SELECT o.attempts,s.type,s.created_at,e.normalized_email FROM auth_security_notice_outbox o JOIN auth_security_events s ON s.id=o.event_id AND s.user_id=o.user_id JOIN users u ON u.id=o.user_id JOIN auth_emails e ON e.user_id=u.id JOIN auth_security_notice_email_versions v ON v.user_id=u.id AND v.version||':'||?=o.email_version WHERE o.event_id=? AND o.state='sending' AND u.is_active=1 AND u.deleted_at IS NULL AND e.verified_at>0`,
    )
      .bind(env.AUTH_SECURITY_NOTICE_DELIVERY_BATCH, item.event_id)
      .first();
    let state = "cancelled";
    if (
      securityNoticeAvailable(env) &&
      row &&
      Object.hasOwn(labels, row.type) &&
      emailFormat.test(row.normalized_email)
    )
      state = await sendNotice(
        env,
        row.normalized_email,
        row.type,
        row.created_at,
      );
    if (state === "retry" && row.attempts >= 3) state = "failed";
    const completed = now();
    await env.DB.prepare(
      "UPDATE auth_security_notice_outbox SET state=?,updated_at=?,next_attempt_at=? WHERE event_id=? AND state='sending'",
    )
      .bind(
        state,
        completed,
        completed + (row?.attempts || 1) * 300,
        item.event_id,
      )
      .run();
  }
}
