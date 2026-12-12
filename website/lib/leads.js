import 'server-only';
import { promises as fs } from 'fs';
import path from 'path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { put, list, del } from '@vercel/blob';
import { blobEnabled } from './storage';
const PREFIX = 'leads/';
const LOCAL_DIR = path.join(process.cwd(), 'data', 'leads');
// Requests are stored scrambled (AES-256-GCM), so the stored files are unreadable to anyone without the site's secret.
function key() {
  const s = process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || 'local-test-only';
  return createHash('sha256')
    .update('steelwise-leads:' + s)
    .digest();
}
function seal(text) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function open(buf) {
  const d = createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}
export async function saveLead(input) {
  const at = new Date().toISOString();
  const sealed = seal(JSON.stringify({ ...input, at }));
  if (blobEnabled()) {
    await put(`${PREFIX}${Date.now()}.bin`, sealed, {
      access: 'public',
      contentType: 'application/octet-stream',
      addRandomSuffix: true,
    });
  } else {
    await fs.mkdir(LOCAL_DIR, { recursive: true });
    await fs.writeFile(path.join(LOCAL_DIR, `${Date.now()}-${randomBytes(4).toString('hex')}.bin`), sealed);
  }
}
export async function listLeads() {
  const out = [];
  try {
    if (blobEnabled()) {
      const { blobs } = await list({ prefix: PREFIX, limit: 1000 });
      await Promise.all(
        blobs.map(async (b) => {
          try {
            const res = await fetch(b.url, { cache: 'no-store' });
            if (!res.ok) return;
            out.push({ ...JSON.parse(open(Buffer.from(await res.arrayBuffer()))), id: b.url });
          } catch (e) {
            console.error('could not read demo request', e);
          }
        })
      );
    } else {
      const names = await fs.readdir(LOCAL_DIR).catch(() => []);
      for (const n of names) {
        try {
          out.push({ ...JSON.parse(open(await fs.readFile(path.join(LOCAL_DIR, n)))), id: n });
        } catch {}
      }
    }
  } catch (e) {
    console.error('listLeads failed', e);
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
export async function deleteLead(id) {
  if (blobEnabled()) {
    if (!/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/leads\//i.test(id)) throw new Error('bad id');
    await del(id);
  } else {
    if (!/^[0-9a-f-]+\.bin$/i.test(id)) throw new Error('bad id');
    await fs.unlink(path.join(LOCAL_DIR, id));
  }
}
