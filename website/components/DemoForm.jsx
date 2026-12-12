'use client';
import { useState } from 'react';
import { SITE, reachUs } from '@/lib/site';
import './demo-form.css';

export default function DemoForm() {
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError('');
    setState('sending');
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    try {
      const res = await fetch('/api/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Your request did not go through.${reachUs()}`);
      setState('sent');
    } catch (err) {
      setError(err.message);
      setState('idle');
    }
  }

  if (state === 'sent') {
    return (
      <div className="demo-done" role="status">
        <h3>Thanks, we have your request.</h3>
        <p>
          We will reach out within one business day to set up your demo.
          {SITE.phone ? (
            <>
              {' '}
              Need us sooner? Call <a href={SITE.phoneHref}>{SITE.phone}</a>.
            </>
          ) : null}
        </p>
      </div>
    );
  }

  return (
    <form className="demo-form" onSubmit={submit}>
      <div className="demo-grid">
        <label>
          Your name *<input name="name" required maxLength={120} autoComplete="name" />
        </label>
        <label>
          Company
          <input name="company" maxLength={160} autoComplete="organization" />
        </label>
        <label>
          Email
          <input name="email" type="email" maxLength={200} autoComplete="email" />
        </label>
        <label>
          Phone
          <input name="phone" type="tel" maxLength={40} autoComplete="tel" />
        </label>
      </div>
      <div className="demo-grid">
        <label>
          What do you stock and process?
          <input name="processes" maxLength={300} placeholder="Plate, coil, bar, tube; sawing, slitting, plasma…" />
        </label>
        <label>
          How many branches?
          <input name="branches" maxLength={40} placeholder="1, 3, 10+" />
        </label>
      </div>
      <label>
        Anything else?
        <textarea
          name="message"
          rows={4}
          maxLength={2000}
          placeholder="Best times to reach you, the system you use today, or an order you would like us to walk through with you."
        />
      </label>
      <label className="demo-hp" aria-hidden="true">
        Leave this empty
        <input name="website" tabIndex={-1} autoComplete="off" />
      </label>
      <p className="demo-note">Add an email or a phone number so we can reach you.</p>
      {error && (
        <p className="demo-error" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-primary" type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending…' : 'Request a demo'}
      </button>
    </form>
  );
}
