import { promises as fs } from 'fs';
import path from 'path';
import { LOCAL_UPLOADS, blobEnabled } from '@/lib/storage';
const TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};
/** Serves files saved locally during testing. On Vercel, files come straight from Blob storage instead. */
export async function GET(req, { params }) {
  if (blobEnabled()) return new Response('Not found', { status: 404 });
  const name = path.basename((await params).name);
  let buf;
  try {
    buf = await fs.readFile(path.join(LOCAL_UPLOADS, name));
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const type = TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.get('range');
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (m) {
    const start = m[1] ? parseInt(m[1], 10) : 0;
    const end = m[2] ? Math.min(parseInt(m[2], 10), buf.length - 1) : buf.length - 1;
    return new Response(new Uint8Array(buf.subarray(start, end + 1)), {
      status: 206,
      headers: {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${buf.length}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
      },
    });
  }
  return new Response(new Uint8Array(buf), {
    headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(buf.length) },
  });
}
