import { NextResponse } from 'next/server';
import { guardAdmin } from '@/lib/guard';
import { deleteLead, listLeads } from '@/lib/leads';
export const dynamic = 'force-dynamic';
export async function POST(req) {
  const refused = await guardAdmin(req);
  if (refused) return refused;
  let id = '';
  try {
    id = String((await req.json()).id || '');
  } catch {}
  try {
    await deleteLead(id);
  } catch {
    return NextResponse.json({ error: 'That request could not be deleted. Reload the page and try again.' }, { status: 400 });
  }
  return NextResponse.json({ leads: await listLeads() });
}
