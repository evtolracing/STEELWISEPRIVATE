import Link from 'next/link';
import { SITE, signInHref } from '@/lib/site';

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="cols">
          <div>
            <Link href="/" className="brand">
              <img src="/img/steelwise-mark.svg" alt="" width={34} height={34} />
              <span>
                Steel<b>Wise</b>
              </span>
            </Link>
            <p style={{ marginTop: 14, maxWidth: 360 }}>{SITE.tagline}</p>
          </div>
          <div>
            <h4>Product</h4>
            <ul>
              <li>
                <Link href="/#flow">Quote to cash</Link>
              </li>
              <li>
                <Link href="/#ai">AI assistant</Link>
              </li>
              <li>
                <Link href="/features">All features</Link>
              </li>
            </ul>
          </div>
          <div>
            <h4>Talk to us</h4>
            <ul>
              {SITE.phone && (
                <li>
                  <a href={SITE.phoneHref}>{SITE.phone}</a>
                </li>
              )}
              {SITE.email && (
                <li>
                  <a href={`mailto:${SITE.email}`}>{SITE.email}</a>
                </li>
              )}
              <li>
                <Link href="/contact#demo">Book a demo</Link>
              </li>
              <li>
                <a href={signInHref}>Customer sign in</a>
              </li>
            </ul>
          </div>
        </div>
        <div className="legal">
          <span>
            © {new Date().getFullYear()} {SITE.company}. All rights reserved.
          </span>
          <span>{SITE.url.replace(/^https?:\/\//, '')}</span>
        </div>
      </div>
    </footer>
  );
}
