import { z } from "zod/mini";
import { createApiClient } from "@/api/client";

const guest = createApiClient();
const identity = z.object({
  id: z.int().check(z.positive()),
  username: z.string().check(z.minLength(1)),
});
const registered = z.extend(identity, { message: z.string() });

export function registerAccount(
  username: string,
  password: string,
  signal: AbortSignal,
  turnstileToken?: string,
) {
  return guest.request("/api/auth/register", registered, {
    method: "POST",
    body: JSON.stringify({
      username,
      password,
      ...(turnstileToken ? { turnstileToken } : {}),
    }),
    signal,
  });
}
