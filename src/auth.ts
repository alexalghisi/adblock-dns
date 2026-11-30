/**
 * Stateless dashboard sessions: the cookie carries an expiry signed with an
 * HMAC keyed by the admin password, so changing the password logs everyone out.
 */

const COOKIE = "session";
const SESSION_SECONDS = 30 * 24 * 3600;
const encoder = new TextEncoder();

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
  return [...signature].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionCookie(secret: string, now = Date.now()): Promise<string> {
  const expires = Math.floor(now / 1000) + SESSION_SECONDS;
  const token = `${expires}.${await hmac(secret, String(expires))}`;
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export async function isAuthenticated(
  request: Request,
  secret: string | undefined,
  now = Date.now(),
): Promise<boolean> {
  if (!secret) return false;
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([0-9a-f]{64})`));
  if (!match) return false;
  const [, expires, signature] = match;
  if (Number(expires) * 1000 < now) return false;
  return timingSafeEqual(signature, await hmac(secret, expires));
}

export async function checkPassword(candidate: unknown, secret: string | undefined): Promise<boolean> {
  if (!secret || typeof candidate !== "string") return false;
  // Compare digests so the comparison time does not depend on the password length.
  const [a, b] = await Promise.all([hmac("pw", candidate), hmac("pw", secret)]);
  return timingSafeEqual(a, b);
}
