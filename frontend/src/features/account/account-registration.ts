import { z } from "zod";
import { createApiClient } from "@/api/client";

const guest = createApiClient();
const identity = z.object({
  id: z.number().int().positive(),
  username: z.string().min(1),
});
const registered = identity.extend({ message: z.string() });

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
