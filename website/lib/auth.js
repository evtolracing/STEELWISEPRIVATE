import 'server-only';
import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, timingSafeEqual } from 'crypto';
export const COOKIE = 'stw_admin';
const MAX_AGE = 60 * 60 * 24 * 7; // one week
function secretKey() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length >= 32) return new TextEncoder().encode(s);
  // Fall back to a key derived from the password so the site still works if only ADMIN_PASSWORD is set.
  const pw = process.env.ADMIN_PASSWORD || '';
  return new Uint8Array(
    createHash('sha256')
      .update('steelwise-admin:' + pw)
      .digest()
  );
}
export function adminConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD);
}
export function passwordMatches(given) {
  const want = process.env.ADMIN_PASSWORD || '';
  if (!want) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}
export async function createSession() {
  const token = await new SignJWT({ role: 'admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secretKey());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE,
  });
}
export async function clearSession() {
  (await cookies()).delete(COOKIE);
}
export async function isAdmin() {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token || !adminConfigured()) return false;
  try {
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ['HS256'] });
    return payload.role === 'admin';
  } catch {
    return false;
  }
}
