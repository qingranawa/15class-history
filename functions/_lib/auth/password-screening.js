const endpoint = "https://api.pwnedpasswords.com/range/";
const maxResponseBytes = 500000;
export const officialScreeningNoticeVersion = "hibp-privacy-20270101-v1";
export const officialScreeningNotice =
  "为防止选择已公开泄露的密码，本站可在服务端通过 Have I Been Pwned 核验，仅发送密码摘要开头5个十六进制字符，不发送密码、完整摘要、账户、邮箱或个人IP地址。Cloudflare全球网络处理请求，短前缀、请求时间及服务器IP等技术日志可能保留最多7天。核验异常不会视为安全；不在逐字输入时查询。免费服务不含其数据处理协议。";
// Strict mode selection. The old offline mode remains the default and never calls a provider.
export async function passwordScreeningMode(env) {
  try {
    const row = await env.DB.prepare(
      "SELECT config_value FROM system_config WHERE config_key='auth_password_screening_mode'",
    ).first();
    const value = row?.config_value ?? "offline";
    return ["offline", "hibp-self-v1"].includes(value) ? value : null;
  } catch {
    return null;
  }
}
// Receipts are written only by a separately approved future privacy-admission workflow.
// No request payload or roster identity can assert the required legal/privacy determination.
export async function officialScreeningPermitted(env, context) {
  if (
    !Number.isSafeInteger(context?.recentSelfUserId) ||
    context.recentSelfUserId < 1 ||
    context.noticeVersion !== officialScreeningNoticeVersion
  )
    return false;
  const now = Math.floor(Date.now() / 1000);
  try {
    const row = await env.DB.prepare(
      `SELECT p.revision FROM auth_password_screening_policy p JOIN auth_password_screening_receipts r ON r.policy_revision=p.revision AND r.notice_version=p.notice_version WHERE p.id=1 AND p.mode='hibp-self-v1' AND p.notice_version=? AND p.approved_at<=? AND p.expires_at>? AND p.revoked_at IS NULL AND length(p.approval_ref)>0 AND r.user_id=? AND r.approved_at<=? AND r.expires_at>? AND r.revoked_at IS NULL AND length(r.privacy_review_ref)>0`,
    )
      .bind(
        officialScreeningNoticeVersion,
        now,
        now,
        context.recentSelfUserId,
        now,
        now,
      )
      .first();
    return Boolean(row);
  } catch {
    return false;
  }
}
// Return true = exact positive match, false = complete valid non-match, null = unavailable.
// The only external input is a short prefix of a prospective password. No Request or
// identity reaches this function; response data is processed transiently, never retained.
export async function screenOfficialPassword(password, fetcher = fetch) {
  let reader;
  try {
    const timeout = AbortSignal.timeout(5000);
    const full = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password)),
      ),
      (byte) => byte.toString(16).padStart(2, "0"),
    )
      .join("")
      .toUpperCase();
    const response = await fetcher(endpoint + full.slice(0, 5), {
      method: "GET",
      headers: {
        Accept: "text/plain",
        "Add-Padding": "true",
        "User-Agent": "ClassHistory-password-screening/1",
      },
      redirect: "error",
      cache: "no-store",
      signal: timeout,
    });
    if (response.status !== 200 || !response.body) {
      if (response.body) await response.body.cancel();
      return null;
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let remainder = "",
      bytes = 0,
      rows = 0,
      matchingRows = 0,
      hit = false;
    function consume(line) {
      if (line.endsWith("\r")) line = line.slice(0, -1);
      const match = /^([A-F0-9]{35}):(\d+)$/.exec(line);
      if (!match) throw new Error("invalid response");
      const count = Number(match[2]);
      if (!Number.isSafeInteger(count) || count < 0)
        throw new Error("invalid response");
      rows++;
      if (match[1] === full.slice(5)) {
        if (++matchingRows > 1) throw new Error("invalid response");
        if (count > 0) hit = true;
      }
    }
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxResponseBytes || timeout.aborted) return null;
      const lines = (remainder + decoder.decode(value, { stream: true })).split(
        "\n",
      );
      remainder = lines.pop();
      for (const line of lines) consume(line);
      if (remainder.length > 64) return null;
    }
    remainder += decoder.decode();
    if (remainder) consume(remainder);
    return rows && !timeout.aborted ? hit : null;
  } catch {
    return null;
  } finally {
    if (reader) {
      try {
        await reader.cancel();
      } catch {}
    }
  }
}
