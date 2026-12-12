import 'server-only';
import { promises as fs } from 'fs';
import path from 'path';
import { put, list, del } from '@vercel/blob';
import { emptyManifest } from './media';
/**
 * Where uploads and the list of what is shown live.
 * On Vercel: a Vercel Blob store (BLOB_READ_WRITE_TOKEN is set).
 * Anywhere else: the local data/ folder, for testing.
 */
export const blobEnabled = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const MANIFEST_PREFIX = 'site/manifest-';
const DATA_DIR = path.join(process.cwd(), 'data');
const LOCAL_MANIFEST = path.join(DATA_DIR, 'manifest.json');
export const LOCAL_UPLOADS = path.join(DATA_DIR, 'uploads');
function normalize(raw) {
  const m = emptyManifest();
  if (raw && typeof raw === 'object') {
    const r = raw;
    if (r.slots && typeof r.slots === 'object') m.slots = r.slots;
    if (Array.isArray(r.gallery)) m.gallery = r.gallery;
    if (typeof r.updatedAt === 'string') m.updatedAt = r.updatedAt;
  }
  return m;
}
export async function readManifest() {
  try {
    if (blobEnabled()) {
      // Each save writes a new file, so a cached copy is never served.
      const { blobs } = await list({ prefix: MANIFEST_PREFIX, limit: 100 });
      if (!blobs.length) return emptyManifest();
      const newest = blobs.sort((a, b) => +new Date(b.uploadedAt) - +new Date(a.uploadedAt))[0];
      // Each saved list has its own file name, so caching it is safe and keeps the pages static.
      const res = await fetch(newest.url, { cache: 'force-cache' });
      if (!res.ok) return emptyManifest();
      return normalize(await res.json());
    }
    const text = await fs.readFile(LOCAL_MANIFEST, 'utf8');
    return normalize(JSON.parse(text));
  } catch (err) {
    if (err?.code !== 'ENOENT') console.error('readManifest failed', err);
    return emptyManifest();
  }
}
export async function writeManifest(m) {
  const next = { ...m, updatedAt: new Date().toISOString() };
  const body = JSON.stringify(next, null, 2);
  if (blobEnabled()) {
    await put(`${MANIFEST_PREFIX}${Date.now()}.json`, body, {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
    });
    // Keep the five newest copies as a safety net, delete the rest.
    const { blobs } = await list({ prefix: MANIFEST_PREFIX, limit: 100 });
    const old = blobs
      .sort((a, b) => +new Date(b.uploadedAt) - +new Date(a.uploadedAt))
      .slice(5)
      .map((b) => b.url);
    if (old.length) await del(old).catch((e) => console.error('manifest cleanup failed', e));
  } else {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(LOCAL_MANIFEST, body);
  }
  return next;
}
/** Delete a file this site uploaded. Built-in default pictures are never touched. */
export async function deleteStoredFile(url) {
  try {
    if (blobEnabled()) {
      if (/\.blob\.vercel-storage\.com\//.test(url)) await del(url);
    } else if (url.startsWith('/api/media/')) {
      const name = path.basename(url);
      await fs.unlink(path.join(LOCAL_UPLOADS, name));
    }
  } catch (err) {
    console.error('deleteStoredFile failed', url, err);
  }
}
