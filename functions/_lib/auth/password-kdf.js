import { hashPassword, verifyPassword } from "../utils.js";

const FORMAT = /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{64}$/;
const hasBinding = (env) => typeof env?.PASSWORD_KDF?.getByName === "function";
export const isScryptCredential = (stored) =>
  typeof stored === "string" && FORMAT.test(stored);

export function passwordKdfApproved(env) {
  return env?.AUTH_PASSWORD_KDF_APPROVED === "true" && hasBinding(env);
}

function service(env) {
  return env.PASSWORD_KDF.getByName("password-kdf-v1");
}

// null represents a temporary computation failure, not a wrong password.
export async function createAccountPassword(
  env,
  password,
  { modern = false } = {},
) {
  try {
    if (!modern) return await hashPassword(password);
    if (!passwordKdfApproved(env)) return null;
    const stored = await service(env).createCredential(password);
    return isScryptCredential(stored) ? stored : null;
  } catch {
    return null;
  }
}

export async function verifyAccountPassword(env, password, stored) {
  try {
    if (!isScryptCredential(stored))
      return await verifyPassword(password, stored);
    // Turning off new password writes must not lock out already migrated users.
    if (!hasBinding(env)) return null;
    const result = await service(env).verifyCredential(password, stored);
    return typeof result === "boolean" ? result : null;
  } catch {
    return null;
  }
}
