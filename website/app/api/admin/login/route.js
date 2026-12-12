import { NextResponse } from 'next/server';
import { adminConfigured, createSession, passwordMatches } from '@/lib/auth';
// Slow down password guessing: at most 10 wrong tries per address every 15 minutes.
const failures = new Map();
const WINDOW = 15 * 60 * 1000;
export async function POST(req) {
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  const now = Date.now();
  const f = failures.get(ip);
  if (f && now - f.first < WINDOW && f.count >= 10) {
    return NextResponse.json({ error: 'Too many wrong passwords. Wait 15 minutes and try again.' }, { status: 429 });
  }
  if (!adminConfigured()) {
    return NextResponse.json({ error: 'The admin password has not been set up on this website yet.' }, { status: 503 });
  }
  let password = '';
  try {
    password = String((await req.json()).password || '');
  } catch {}
  if (!passwordMatches(password)) {
    const entry = f && now - f.first < WINDOW ? f : { count: 0, first: now };
    entry.count++;
    failures.set(ip, entry);
    await new Promise((r) => setTimeout(r, 600));
    return NextResponse.json({ error: 'That password is not right.' }, { status: 401 });
  }
  failures.delete(ip);
  await createSession();
  return NextResponse.json({ ok: true });
}
