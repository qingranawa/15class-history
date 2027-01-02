import { z } from "zod/mini";
export const capabilitiesSchema = z.object({
  passkey: z.boolean(),
  passkeyRegistration: z.optional(z.boolean()),
  voluntaryPasskeys: z.optional(z.boolean()),
  totp: z.boolean(),
  emailOtp: z.boolean(),
  recovery: z.boolean(),
  turnstile: z.object({
    enabled: z.boolean(),
    siteKey: z.optional(z.string()),
    loginRequired: z.optional(z.boolean()),
    registerRequired: z.optional(z.boolean()),
    emailRequired: z.optional(z.boolean()),
  }),
  socialProviders: z.array(z.enum(["apple", "google", "microsoft", "github"])),
  passwordMinLength: z.optional(z.int()),
  passwordMaxLength: z.optional(z.nullable(z.int())),
  passwordWriteEnabled: z.optional(z.boolean()),
  unifiedAuth: z.optional(z.boolean()),
  recentVerificationAvailable: z.optional(z.boolean()),
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;
export const pendingSchema = z.object({
  status: z.enum(["requires_factor", "requires_enrollment"]),
  transactionId: z.string().check(z.minLength(1)),
  methods: z.array(z.string()),
  expiresAt: z.number(),
});
export const sessionSchema = z.object({
  id: z.string(),
  authenticatedAt: z.number(),
  expiresAt: z.number(),
  methods: z.array(z.string()),
  assurance: z.string(),
});
export const outcomeSchema = z.union([
  pendingSchema,
  z.object({
    status: z.literal("authenticated"),
    user: z.object({
      id: z.number(),
      username: z.string(),
      role: z.string(),
      accessLevel: z.number(),
    }),
    session: sessionSchema,
    redirectTo: z.optional(z.string()),
  }),
]);
export type AuthOutcome = z.infer<typeof outcomeSchema>;
export type PendingOutcome = z.infer<typeof pendingSchema>;
export const transactionSchema = z.object({
  transactionId: z.string(),
  expiresAt: z.number(),
});
export const okSchema = z.object({ ok: z.literal(true) });
export const securitySchema = z.object({
  password: z.object({ configured: z.boolean() }),
  email: z.object({ masked: z.nullable(z.string()), verified: z.boolean() }),
  mfa: z.object({
    totpEnabled: z.boolean(),
    passkeyCount: z.number(),
    recoveryCodesRemaining: z.number(),
  }),
  policy: z.object({
    requiredMethods: z.array(z.string()),
    enrollmentRequired: z.boolean(),
  }),
  session: sessionSchema,
  available: z.extend(capabilitiesSchema, {
    totpRegistration: z.optional(z.boolean()),
    voluntaryTotp: z.optional(z.boolean()),
  }),
});
export const providers = {
  apple: "Apple",
  google: "Google",
  microsoft: "Microsoft",
  github: "GitHub",
};
export function methodLabel(method: string) {
  return (
    (
      {
        password: "密码",
        passkey: "通行密钥",
        voluntary_passkey: "通行密钥（自愿）",
        totp: "动态验证码",
        email: "邮箱验证码",
        emailOtp: "邮箱验证码",
        email_otp: "邮箱验证码",
        recovery: "恢复代码",
        recovery_code: "恢复代码",
      } as Record<string, string>
    )[method] ?? method
  );
}
export function dateTime(seconds: number | null) {
  if (seconds === null) return "尚未使用";
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date)
    : "时间未知";
}
export function json(
  body: unknown,
  signal?: AbortSignal,
  method = "POST",
): RequestInit {
  return { method, body: JSON.stringify(body), ...(signal ? { signal } : {}) };
}

export const recentVerificationSchema = z.object({
  status: z.enum([
    "inactive",
    "active",
    "expired",
    "terminated",
    "invalidated",
  ]),
  serverNow: z.int(),
  verifiedAt: z.nullable(z.int()),
  expiresAt: z.nullable(z.int()),
  assurance: z.nullable(z.string()),
  reusableScopeIds: z.array(z.string()),
});
export const recentVerificationResponseSchema = z.object({
  available: z.boolean(),
  recentVerification: z.nullable(recentVerificationSchema),
});
export type RecentVerification = z.infer<typeof recentVerificationSchema>;
