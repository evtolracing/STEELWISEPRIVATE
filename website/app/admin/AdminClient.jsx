'use client';
import { useRef, useState } from 'react';
import { ALLOWED_TYPES, MAX_UPLOAD_BYTES, kindFromType } from '@/lib/media';
const ACCEPT = ALLOWED_TYPES.join(',');
async function uploadFile(file, useBlob, onProgress) {
  const kind = kindFromType(file.type);
  if (!kind || !ALLOWED_TYPES.includes(file.type)) {
    throw new Error(`“${file.name}” is not a picture (JPG, PNG, WebP, GIF) or video (MP4, WebM, MOV).`);
  }
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`“${file.name}” is over 500 MB. Make it smaller and try again.`);
  // The stored name never uses the original file name, so nothing private in it ends up public.
  const ext = (file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] || '').toLowerCase();
  const pathname = `media/${kind}-${Date.now()}${ext}`;
  if (useBlob) {
    const { upload } = await import('@vercel/blob/client');
    const blob = await upload(pathname, file, {
      access: 'public',
      handleUploadUrl: '/api/admin/upload',
      multipart: file.size > 25 * 1024 * 1024,
      onUploadProgress: ({ percentage }) => onProgress(Math.round(percentage)),
    });
    return { url: blob.url, kind };
  }
  return await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/upload');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 200 && data.url) resolve({ url: data.url, kind });
      else reject(new Error(data.error || 'The upload did not finish. Try again.'));
    };
    xhr.onerror = () => reject(new Error('The upload was cut off. Check your connection and try again.'));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
export default function AdminClient({ initial, slots, useBlob, initialLeads }) {
  const [m, setM] = useState(initial);
  const [leads, setLeads] = useState(initialLeads);
  const [confirmLead, setConfirmLead] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(null);
  const [progress, setProgress] = useState(null);
  async function change(body, okText) {
    const res = await fetch('/api/admin/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = '/admin/login';
      throw new Error(data.error);
    }
    if (!res.ok) throw new Error(data.error || 'That change was not saved. Try again.');
    setM(data);
    setStatus({ kind: 'ok', text: okText });
  }
  async function run(key, fn) {
    setBusy(key);
    setStatus(null);
    setProgress(null);
    try {
      await fn();
    } catch (e) {
      setStatus({ kind: 'error', text: e.message || 'Something went wrong. Try again.' });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }
  const removeLead = (id) =>
    run(`lead:${id}`, async () => {
      const res = await fetch('/api/admin/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        window.location.href = '/admin/login';
        return;
      }
      if (!res.ok) throw new Error(data.error || 'That request was not deleted. Try again.');
      setLeads(data.leads);
      setConfirmLead(null);
      setStatus({ kind: 'ok', text: 'Demo request deleted.' });
    });
  const uploadToSlot = (slot, file) =>
    run(`slot:${slot.key}`, async () => {
      const up = await uploadFile(file, useBlob, setProgress);
      await change(
        { action: 'setSlot', slot: slot.key, ...up, caption: m.slots[slot.key]?.caption, alt: m.slots[slot.key]?.alt },
        `${slot.label}: new ${up.kind === 'video' ? 'video' : 'picture'} is live on the site.`
      );
    });
  const uploadToGallery = (files) =>
    run('gallery:add', async () => {
      const list = Array.from(files);
      for (let i = 0; i < list.length; i++) {
        const up = await uploadFile(list[i], useBlob, (p) => setProgress(Math.round(((i + p / 100) / list.length) * 100)));
        await change(
          { action: 'addGallery', ...up },
          list.length > 1 ? `${i + 1} of ${list.length} added to the gallery.` : 'Added to the gallery.'
        );
      }
    });
  return (
    <div className="admin">
      <header className="admin-top">
        <div className="admin-wrap admin-top-row">
          <div className="admin-title">
            <img src="/img/steelwise-mark.svg" alt="" width={34} height={34} />
            <span>Website admin</span>
          </div>
          <div className="admin-actions">
            <a className="btn btn-sm btn-ghost" href="/" target="_blank" rel="noreferrer">
              View site
            </a>
            <button
              className="btn btn-sm btn-ghost"
              onClick={async () => {
                await fetch('/api/admin/logout', { method: 'POST' });
                window.location.href = '/admin/login';
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <div className="admin-status-bar" aria-live="polite">
        {busy && (
          <div className="admin-wrap admin-note">
            {progress !== null ? `Uploading… ${progress}%` : 'Saving…'}
            {progress !== null && (
              <div className="admin-progress">
                <div style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
        )}
        {!busy && status && <div className={`admin-wrap admin-note ${status.kind}`}>{status.text}</div>}
      </div>

      <main className="admin-wrap">
        {!useBlob && (
          <p className="admin-warn">Test mode: uploads are saved on this computer only. On the live website they are stored online.</p>
        )}

        <section>
          <h2>Demo requests{leads.length ? ` (${leads.length})` : ''}</h2>
          <p className="admin-help">
            Sent from the Book a demo form on the Contact page, newest first. Only people signed in here can see them.
          </p>
          {leads.length === 0 ? (
            <p className="admin-empty">No demo requests yet.</p>
          ) : (
            <div className="admin-leads">
              {leads.map((l) => (
                <article className="admin-lead" key={l.id}>
                  <div className="admin-lead-head">
                    <h3>
                      {l.name}
                      {l.company ? `, ${l.company}` : ''}
                    </h3>
                    <time dateTime={l.at} suppressHydrationWarning>
                      {new Date(l.at).toLocaleString()}
                    </time>
                  </div>
                  <dl>
                    {l.email && (
                      <>
                        <dt>Email</dt>
                        <dd>
                          <a href={`mailto:${l.email}`}>{l.email}</a>
                        </dd>
                      </>
                    )}
                    {l.phone && (
                      <>
                        <dt>Phone</dt>
                        <dd>
                          <a href={`tel:${l.phone.replace(/[^0-9+]/g, '')}`}>{l.phone}</a>
                        </dd>
                      </>
                    )}
                    {l.processes && (
                      <>
                        <dt>Processes</dt>
                        <dd>{l.processes}</dd>
                      </>
                    )}
                    {l.branches && (
                      <>
                        <dt>Branches</dt>
                        <dd>{l.branches}</dd>
                      </>
                    )}
                  </dl>
                  {l.message && <p>{l.message}</p>}
                  <div className="admin-buttons">
                    {confirmLead === l.id ? (
                      <span className="admin-confirm">
                        <button className="btn btn-sm btn-danger" disabled={!!busy} onClick={() => removeLead(l.id)}>
                          Yes, delete
                        </button>
                        <button className="btn btn-sm btn-outline" onClick={() => setConfirmLead(null)}>
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button className="btn btn-sm btn-outline" disabled={!!busy} onClick={() => setConfirmLead(l.id)}>
                        Delete
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2>Pictures and videos on the pages</h2>
          <p className="admin-help">
            Each box is one place on the website. Upload a picture or a video to put it there; it shows on the site straight away. Pictures:
            JPG, PNG, WebP or GIF. Videos: MP4, WebM or MOV, up to 500 MB. Check that no customer names, addresses or prices are visible
            before you upload.
          </p>
          <div className="admin-grid">
            {slots.map((s) => (
              <SlotCard
                key={s.key}
                slot={s}
                item={m.slots[s.key] || null}
                disabled={!!busy}
                busyHere={busy === `slot:${s.key}`}
                onUpload={(f) => uploadToSlot(s, f)}
                onClear={() =>
                  run(`slot:${s.key}`, () =>
                    change(
                      { action: 'clearSlot', slot: s.key },
                      s.fallback ? `${s.label}: back to the built-in picture.` : `${s.label}: removed from the site.`
                    )
                  )
                }
                onSaveText={(caption, alt) =>
                  run(`slot:${s.key}`, () => change({ action: 'updateSlotText', slot: s.key, caption, alt }, 'Description saved.'))
                }
              />
            ))}
          </div>
        </section>

        <section>
          <div className="admin-row-head">
            <div>
              <h2>Gallery</h2>
              <p className="admin-help">
                Pictures and videos shown together in a “See SteelWise in action” section near the bottom of the home page. The section is
                hidden while the gallery is empty.
              </p>
            </div>
            <FileButton label="Add to gallery" multiple disabled={!!busy} onFiles={uploadToGallery} />
          </div>
          {m.gallery.length === 0 ? (
            <p className="admin-empty">The gallery is empty.</p>
          ) : (
            <div className="admin-grid">
              {m.gallery.map((g, i) => (
                <GalleryCard
                  key={g.id}
                  item={g}
                  first={i === 0}
                  last={i === m.gallery.length - 1}
                  disabled={!!busy}
                  onMove={(dir) => run(`g:${g.id}`, () => change({ action: 'moveGallery', id: g.id, dir }, 'Order saved.'))}
                  onRemove={() => run(`g:${g.id}`, () => change({ action: 'removeGallery', id: g.id }, 'Removed from the gallery.'))}
                  onSaveText={(caption, alt) =>
                    run(`g:${g.id}`, () => change({ action: 'updateGallery', id: g.id, caption, alt }, 'Description saved.'))
                  }
                />
              ))}
            </div>
          )}
        </section>
        {m.updatedAt && <p className="admin-help">Last change: {new Date(m.updatedAt).toLocaleString()}</p>}
      </main>
    </div>
  );
}
function FileButton({ label, multiple, disabled, onFiles }) {
  const ref = useRef(null);
  return (
    <>
      <button type="button" className="btn btn-sm btn-primary" disabled={disabled} onClick={() => ref.current?.click()}>
        {label}
      </button>
      <input
        ref={ref}
        type="file"
        accept={ACCEPT}
        multiple={multiple}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </>
  );
}
function Preview({ item }) {
  return item.kind === 'video' ? (
    <video src={item.url} controls muted playsInline preload="metadata" />
  ) : (
    <img src={item.url} alt={item.alt || ''} />
  );
}
function TextFields({ item, disabled, onSave }) {
  const [caption, setCaption] = useState(item.caption || '');
  const [alt, setAlt] = useState(item.alt || '');
  const dirty = caption !== (item.caption || '') || alt !== (item.alt || '');
  return (
    <div className="admin-fields">
      <label>
        Caption shown under it (optional)
        <input value={caption} maxLength={300} onChange={(e) => setCaption(e.target.value)} />
      </label>
      <label>
        What it shows, for screen readers and search (optional)
        <input value={alt} maxLength={300} onChange={(e) => setAlt(e.target.value)} />
      </label>
      {dirty && (
        <button className="btn btn-sm btn-outline" disabled={disabled} onClick={() => onSave(caption, alt)}>
          Save description
        </button>
      )}
    </div>
  );
}
function ConfirmButton({ label, confirm, disabled, onConfirm }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button className="btn btn-sm btn-danger" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  return (
    <span className="admin-confirm">
      <button
        className="btn btn-sm btn-danger"
        disabled={disabled}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirm}
      </button>
      <button className="btn btn-sm btn-outline" onClick={() => setAsking(false)}>
        Keep it
      </button>
    </span>
  );
}
function SlotCard(props) {
  const { slot, item } = props;
  const shown = item || slot.fallback || null;
  return (
    <div className={`admin-card${props.busyHere ? ' busy' : ''}`}>
      <h3>{slot.label}</h3>
      <p className="admin-help">{slot.where}</p>
      <div className="admin-preview">
        {shown ? <Preview item={shown} /> : <span>Nothing here yet</span>}
        {!item && slot.fallback && <em className="admin-badge">Built-in picture</em>}
      </div>
      <div className="admin-buttons">
        <FileButton label={item || slot.fallback ? 'Replace' : 'Upload'} disabled={props.disabled} onFiles={(f) => props.onUpload(f[0])} />
        {item && (
          <ConfirmButton
            label={slot.fallback ? 'Use built-in picture' : 'Remove'}
            confirm={slot.fallback ? 'Yes, switch back' : 'Yes, remove'}
            disabled={props.disabled}
            onConfirm={props.onClear}
          />
        )}
      </div>
      {item && <TextFields key={item.id} item={item} disabled={props.disabled} onSave={props.onSaveText} />}
    </div>
  );
}
function GalleryCard(props) {
  return (
    <div className="admin-card">
      <div className="admin-preview">
        <Preview item={props.item} />
      </div>
      <div className="admin-buttons">
        <button
          className="btn btn-sm btn-outline"
          disabled={props.disabled || props.first}
          onClick={() => props.onMove('up')}
          aria-label="Move earlier"
        >
          ← Earlier
        </button>
        <button
          className="btn btn-sm btn-outline"
          disabled={props.disabled || props.last}
          onClick={() => props.onMove('down')}
          aria-label="Move later"
        >
          Later →
        </button>
        <ConfirmButton label="Delete" confirm="Yes, delete" disabled={props.disabled} onConfirm={props.onRemove} />
      </div>
      <TextFields key={props.item.id} item={props.item} disabled={props.disabled} onSave={props.onSaveText} />
    </div>
  );
}
