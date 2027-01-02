export const securityViews = {
  password: {
    title: "密码",
    description: "修改密码，管理账户的基本登录凭证。",
  },
  passkeys: {
    title: "通行密钥",
    description: "用于安全登录和确认身份，可以登记多个。",
  },
  totp: {
    title: "动态验证码",
    description: "使用验证器应用为密码登录增添一重验证。",
  },
  recovery: {
    title: "恢复代码",
    description: "管理安全凭据丢失时可使用的一次性恢复代码。",
  },
  email: {
    title: "安全邮箱",
    description: "查看和管理经过验证的安全邮箱。",
  },
  social: {
    title: "第三方账户",
    description: "管理已经关联的外部认证方式。",
  },
  sessions: {
    title: "登录会话",
    description: "查看当前及其他有效会话，并注销不再使用的会话。",
  },
  trusted: {
    title: "可信设备",
    description: "管理实际登记的设备及其信任状态。",
  },
  activity: {
    title: "安全活动",
    description: "查看服务器记录的登录和账户安全事件。",
  },
} satisfies Record<string, { title: string; description: string }>;

export type SecurityView = keyof typeof securityViews;

export function securityViewFromSearch(
  search: URLSearchParams | string,
): SecurityView | null {
  const value =
    typeof search === "string"
      ? new URLSearchParams(search).get("security")
      : search.get("security");
  return value && Object.hasOwn(securityViews, value)
    ? (value as SecurityView)
    : null;
}

export function securityViewLabel(view: SecurityView) {
  return securityViews[view].title;
}

export function securityViewLink(view?: SecurityView) {
  return "/account?tab=security" + (view ? `&security=${view}` : "");
}
