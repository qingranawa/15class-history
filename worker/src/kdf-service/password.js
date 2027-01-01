import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// The version pins the OWASP scrypt profile validated on the isolated Cloudflare DO.
// No caller controls the work factor, salt size, or output size.
const FORMAT = "scrypt-v1";
const PROFILE = Object.freeze({
  N: 65536,
  r: 8,
  p: 2,
  maxmem: 96 * 1024 * 1024,
});
const STORED = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{64})$/;
const validInput = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 256 &&
  Array.from(value).length <= 128;

function derive(password, salt) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, PROFILE, (error, result) => {
      if (error) reject(new Error("Password computation unavailable"));
      else resolve(result);
    });
  });
}

export async function createPasswordCredential(password) {
  if (!validInput(password)) throw new Error("Invalid password input");
  const salt = randomBytes(16);
  const result = await derive(password, salt);
  try {
    return `${FORMAT}:${salt.toString("hex")}:${result.toString("hex")}`;
  } finally {
    result.fill(0);
  }
}

export async function verifyPasswordCredential(password, stored) {
  const match = typeof stored === "string" && STORED.exec(stored);
  if (!validInput(password) || !match) return false;
  const expected = Buffer.from(match[2], "hex");
  const result = await derive(password, Buffer.from(match[1], "hex"));
  try {
    return timingSafeEqual(result, expected);
  } finally {
    result.fill(0);
    expected.fill(0);
  }
}
