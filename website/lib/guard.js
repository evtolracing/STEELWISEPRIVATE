import 'server-only';
import { NextResponse } from 'next/server';
import { isAdmin } from './auth';
/** Refuse cross-site requests and anyone not signed in. Returns a response to send, or null to go ahead. */
export async function guardAdmin(req) {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (origin && host && new URL(origin).host !== host) {
    return NextResponse.json({ error: 'This request came from another website and was refused.' }, { status: 403 });
  }
  if (!(await isAdmin())) {
    return NextResponse.json({ error: 'You are signed out. Sign in again to make changes.' }, { status: 401 });
  }
  return null;
}
