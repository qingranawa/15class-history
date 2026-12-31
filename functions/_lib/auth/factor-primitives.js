import { jsonResponse } from "../utils.js";

export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const failure = (error, status = 400, code = "INVALID_REQUEST") =>
  jsonResponse({ error, code }, status);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const randomHex = (bytes = 32) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
export function keyConfigured(env) {
  return (
    typeof env.AUTH_FACTORS_KEY === "string" &&
    /^[a-f0-9]{64}$/i.test(env.AUTH_FACTORS_KEY)
  );
}
function keyBytes(env) {
  if (!keyConfigured(env))
    throw new Error("Authentication factors unavailable");
  return Uint8Array.from(env.AUTH_FACTORS_KEY.match(/../g), (x) =>
    parseInt(x, 16),
  );
}
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const unhex = (input) =>
  Uint8Array.from(input.match(/../g), (x) => parseInt(x, 16));
export async function seal(env, purpose, plaintext) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(purpose) },
    key,
    encoder.encode(plaintext),
  );
  return "v1:" + hex(iv) + ":" + hex(encrypted);
}
export async function open(env, purpose, value) {
  const [version, iv, ciphertext] = String(value).split(":");
  if (
    version !== "v1" ||
    !/^[a-f0-9]{24}$/.test(iv) ||
    !/^(?:[a-f0-9]{2})+$/.test(ciphertext)
  )
    throw new Error("Invalid credential envelope");
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return decoder.decode(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: unhex(iv),
        additionalData: encoder.encode(purpose),
      },
      key,
      unhex(ciphertext),
    ),
  );
}
export async function digest(env, purpose, value) {
  // Keyed storage: a database reader alone cannot enumerate short OTPs.
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(JSON.stringify([purpose, value])),
    ),
  );
}
export async function takeFactorRate(env, purpose, key, limit, seconds = 600) {
  const now = nowSeconds();
  const bucket = await digest(
    env,
    "rate",
    JSON.stringify([purpose, key, Math.floor(now / seconds)]),
  );
  const result = await env.DB.prepare(
    `INSERT INTO auth_rate_limits(bucket,count,expires_at) VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<?`,
  )
    .bind(bucket, now + seconds * 2, limit)
    .run();
  return Number(result.meta?.changes) === 1;
}
