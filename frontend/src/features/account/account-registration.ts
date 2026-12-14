import { z } from "zod";
import { createApiClient } from "@/api/client";

const guest = createApiClient();
const identity = z.object({ id: z.number().int().positive(), username: z.string().min(1) });
const registered = identity.extend({ message: z.string() });
const activated = z.object({ message: z.string(), user: identity });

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
