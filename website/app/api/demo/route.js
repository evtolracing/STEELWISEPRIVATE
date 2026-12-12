import { NextResponse } from 'next/server';
import { saveLead } from '@/lib/leads';
import { SITE, reachUs } from '@/lib/site';
// At most 5 requests per address every 10 minutes, to keep out junk.
const hits = new Map();
const WINDOW = 10 * 60 * 1000;
const clean = (v, max) =>
  String(v ?? '')
    .replace(new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]', 'g'), '')
    .trim()
    .slice(0, max);
export async function POST(req) {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (origin && host && new URL(origin).host !== host) {
    return NextResponse.json({ error: 'This request came from another website and was refused.' }, { status: 403 });
  }
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW);
  if (recent.length >= 5) {
    return NextResponse.json({ error: `Too many requests at once.${reachUs()}` }, { status: 429 });
  }
  let body = {};
  try {
    body = await req.json();
  } catch {}
  // Hidden field that people never see; bots fill it in. Pretend it worked.
  if (clean(body.website, 200)) return NextResponse.json({ ok: true });
  const lead = {
    name: clean(body.name, 120),
    company: clean(body.company, 160),
    email: clean(body.email, 200),
    phone: clean(body.phone, 40),
    processes: clean(body.processes, 300),
    branches: clean(body.branches, 40),
    message: clean(body.message, 2000),
  };
  if (!lead.name) return NextResponse.json({ error: 'Please add your name.' }, { status: 400 });
  if (!lead.email && !lead.phone) {
    return NextResponse.json({ error: 'Please add an email or a phone number so we can reach you.' }, { status: 400 });
  }
  if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
    return NextResponse.json({ error: 'That email address does not look right.' }, { status: 400 });
  }
  recent.push(now);
  hits.set(ip, recent);
  try {
    await saveLead(lead);
  } catch (e) {
    console.error('saveLead failed', e);
    return NextResponse.json({ error: `Your request did not go through.${reachUs()}` }, { status: 500 });
  }
  await sendAlert(lead).catch((e) => console.error('demo email alert failed', e));
  return NextResponse.json({ ok: true });
}
/** Optional email alert. Only runs once RESEND_API_KEY and DEMO_EMAIL_FROM are set on the website. */
async function sendAlert(lead) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.DEMO_EMAIL_FROM;
  const to = process.env.DEMO_EMAIL_TO || SITE.email;
  if (!apiKey || !from || !to) return;
  const text = [
    `Name: ${lead.name}`,
    `Company: ${lead.company}`,
    `Email: ${lead.email}`,
    `Phone: ${lead.phone}`,
    `Stocks and processes: ${lead.processes}`,
    `Branches: ${lead.branches}`,
    '',
    lead.message,
  ].join('\n');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to,
      reply_to: lead.email || undefined,
      subject: `SteelWise demo request: ${lead.company || lead.name}`,
      text,
    }),
  });
  if (!res.ok) throw new Error(`email service said ${res.status}`);
}
