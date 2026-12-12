'use client';
import Link from 'next/link';
import { useState } from 'react';
import { demoHref, signInHref } from '@/lib/site';

export default function Header() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <header className="site-header">
      <div className="wrap">
        <Link href="/" className="brand" onClick={close}>
          <img src="/img/steelwise-mark.svg" alt="" width={38} height={38} />
          <span>
            Steel<b>Wise</b>
          </span>
        </Link>
        <button className="menu-toggle" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
        <nav className={`nav${open ? ' open' : ''}`} aria-label="Main">
          <Link href="/#flow" onClick={close}>
            Quote to cash
          </Link>
          <Link href="/#ai" onClick={close}>
            AI
          </Link>
          <Link href="/features" onClick={close}>
            Features
          </Link>
          <Link href="/contact" onClick={close}>
            Contact
          </Link>
          <a href={signInHref} onClick={close}>
            Sign in
          </a>
          <a className="btn btn-primary" href={demoHref} onClick={close}>
            Book a demo
          </a>
        </nav>
      </div>
    </header>
  );
}
