import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { randomBytes } from 'crypto';
import { guardAdmin } from '@/lib/guard';
import { readManifest, writeManifest, deleteStoredFile, blobEnabled } from '@/lib/storage';
import { SLOT_KEYS } from '@/lib/media';
export const dynamic = 'force-dynamic';
export async function GET(req) {
  const refused = await guardAdmin(req);
  if (refused) return refused;
  return NextResponse.json(await readManifest());
}
const INVISIBLE = new RegExp('[\\u0000-\\u001f\\u007f\\u200b-\\u200f\\u2028\\u2029\\ufeff]', 'g');
function clean(s, max = 300) {
  return typeof s === 'string' ? s.replace(INVISIBLE, '').trim().slice(0, max) : '';
}
/** Only accept files this site stored: our Blob store, or the local test folder. */
function validUrl(url) {
  if (blobEnabled()) return /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/media\//i.test(url);
  return /^\/api\/media\/[\w.-]+$/.test(url);
}
function makeItem(body) {
  const url = clean(body.url, 1000);
  const kind = body.kind;
  if (!validUrl(url)) return 'That file was not uploaded to this website.';
  if (kind !== 'image' && kind !== 'video') return 'Only pictures and videos can be shown.';
  return { id: randomBytes(8).toString('hex'), url, kind, caption: clean(body.caption), alt: clean(body.alt), stored: true };
}
export async function POST(req) {
  const refused = await guardAdmin(req);
  if (refused) return refused;
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 });
  }
  const m = await readManifest();
  const action = body.action;
  const bad = (msg) => NextResponse.json({ error: msg }, { status: 400 });
  if (action === 'setSlot' || action === 'clearSlot') {
    const slot = String(body.slot || '');
    if (!SLOT_KEYS.has(slot)) return bad('That place on the website does not exist.');
    const previous = m.slots[slot];
    if (action === 'setSlot') {
      const item = makeItem(body);
      if (typeof item === 'string') return bad(item);
      m.slots[slot] = item;
    } else {
      delete m.slots[slot];
    }
    if (previous?.stored && !m.gallery.some((g) => g.url === previous.url)) await deleteStoredFile(previous.url);
  } else if (action === 'updateSlotText') {
    const slot = String(body.slot || '');
    const item = m.slots[slot];
    if (!item) return bad('There is no upload in that place to describe.');
    item.caption = clean(body.caption);
    item.alt = clean(body.alt);
  } else if (action === 'addGallery') {
    const item = makeItem(body);
    if (typeof item === 'string') return bad(item);
    m.gallery.push(item);
  } else if (action === 'updateGallery') {
    const item = m.gallery.find((g) => g.id === body.id);
    if (!item) return bad('That gallery item is gone. Reload the page.');
    item.caption = clean(body.caption);
    item.alt = clean(body.alt);
  } else if (action === 'moveGallery') {
    const i = m.gallery.findIndex((g) => g.id === body.id);
    const j = i + (body.dir === 'up' ? -1 : 1);
    if (i < 0) return bad('That gallery item is gone. Reload the page.');
    if (j >= 0 && j < m.gallery.length) [m.gallery[i], m.gallery[j]] = [m.gallery[j], m.gallery[i]];
  } else if (action === 'removeGallery') {
    const item = m.gallery.find((g) => g.id === body.id);
    if (!item) return bad('That gallery item is already gone.');
    m.gallery = m.gallery.filter((g) => g.id !== body.id);
    const stillUsed = Object.values(m.slots).some((s) => s?.url === item.url);
    if (item.stored && !stillUsed) await deleteStoredFile(item.url);
  } else {
    return bad('Unknown change.');
  }
  const saved = await writeManifest(m);
  revalidatePath('/', 'layout');
  return NextResponse.json(saved);
}
