import { ApiError } from "@/api/transport";

export function accountError(error: unknown, action: "login" | "register" | "activation" | "password") {
  // Do not echo service response bodies from credential operations.
  if (action === "activation") return "无法完成身份激活，请核对资料或联系管理员。";
  if (error instanceof ApiError) {
    if (action === "login" && error.status === 401) {
      return "用户名或密码错误。若仍在使用旧版共享密码，请联系编纂委员会办理账户迁移。";
    }
    if (action === "register" && error.status === 409) return "用户名已被占用。";
    if (action === "password" && error.status === 401) return "当前密码错误，或登录已失效。";
    if (error.status === 429) return "操作过于频繁，请稍后再试。";
  }
  if (error instanceof Error && error.message === "浏览器无法保存登录状态") {
    return "浏览器无法保存登录状态，请检查隐私或存储设置。";
  }
  return action === "login" ? "暂时无法登录，请稍后重试。"
    : action === "register" ? "暂时无法注册，请稍后重试。"
      : "暂时无法修改密码，请稍后重试。";
}
