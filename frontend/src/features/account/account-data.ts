import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, createApiClient } from "@/api/client";
import { useSession } from "@/session/session-context";

const guest = createApiClient();
const identity = z.object({ id: z.number().int().positive(), username: z.string().min(1) });
const registered = identity.extend({ message: z.string() });
const activated = z.object({ message: z.string(), user: identity });
export const savedPassword = z.object({ message: z.string() });

const submissions = z.array(z.object({
  id: z.number().int().positive(),
  submitter_id: z.number().int().positive(),
  title: z.string().min(1),
  content: z.string().nullish(),
  decision: z.string().nullish(),
  created_at: z.string().nullish(),
  decision_at: z.string().nullish(),
}));

export function registerAccount(username: string, password: string, signal: AbortSignal) {
  return guest.request("/api/auth/register", registered, {
    method: "POST", body: JSON.stringify({ username, password }), signal,
  });
}

export function activateAccount(input: {
  examNo: string; legalName: string; activationCredential: string; username: string; password: string;
}, signal: AbortSignal) {
  return guest.request("/api/auth/activate", activated, {
    method: "POST", body: JSON.stringify(input), signal,
  });
}

export function useMySubmissions() {
  const { snapshot, request } = useSession();
  const identity = snapshot.identity;
  return useQuery({
    queryKey: ["account", "submissions", identity?.id ?? null, snapshot.epoch],
    networkMode: "always",
    gcTime: 0,
    enabled: !!identity && !!request && snapshot.status === "authenticated",
    queryFn: async ({ signal }) => {
      if (!identity || !request) throw new Error("账户当前不可访问");
      const entries = await request("/api/materials?mine=1", submissions, { signal });
      return entries.filter((item) => item.submitter_id === identity.id);
    },
  });
}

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
