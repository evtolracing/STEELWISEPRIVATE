import { NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import { handleUpload } from '@vercel/blob/client';
import { isAdmin } from '@/lib/auth';
import { guardAdmin } from '@/lib/guard';
import { blobEnabled, LOCAL_UPLOADS } from '@/lib/storage';
import { ALLOWED_TYPES, MAX_UPLOAD_BYTES } from '@/lib/media';
export async function POST(req) {
  if (blobEnabled()) {
    // The browser sends the file straight to Vercel Blob; this only hands out a one-time permission.
    const body = await req.json();
    try {
      const result = await handleUpload({
        body,
        request: req,
        onBeforeGenerateToken: async (pathname) => {
          if (!(await isAdmin())) throw new Error('You are signed out. Sign in again to upload.');
          if (!pathname.startsWith('media/')) throw new Error('Uploads can only go in the media folder.');
          return {
            allowedContentTypes: ALLOWED_TYPES,
            maximumSizeInBytes: MAX_UPLOAD_BYTES,
            addRandomSuffix: true,
          };
        },
      });
      return NextResponse.json(result);
    } catch (err) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
  }
  // Local testing: the file is posted here and saved in data/uploads.
  const refused = await guardAdmin(req);
  if (refused) return refused;
  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'No file was sent.' }, { status: 400 });
  if (!ALLOWED_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: 'Only pictures (JPG, PNG, WebP, GIF) and videos (MP4, WebM, MOV) can be uploaded.' },
      { status: 400 }
    );
  }
  if (file.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: 'That file is over 500 MB.' }, { status: 400 });
  const ext = path
    .extname(file.name)
    .toLowerCase()
    .replace(/[^.a-z0-9]/g, '')
    .slice(0, 6);
  const name = `${Date.now()}-${randomBytes(6).toString('hex')}${ext}`;
  await fs.mkdir(LOCAL_UPLOADS, { recursive: true });
  await fs.writeFile(path.join(LOCAL_UPLOADS, name), Buffer.from(await file.arrayBuffer()));
  return NextResponse.json({ url: `/api/media/${name}` });
}
