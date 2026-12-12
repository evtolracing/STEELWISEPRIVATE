import { SITE, demoHref, signInHref } from '@/lib/site';

export default function Cta() {
  const lines = [
    SITE.phone && { tag: 'Call', href: SITE.phoneHref, text: SITE.phone },
    SITE.email && { tag: 'Email', href: `mailto:${SITE.email}`, text: SITE.email },
    { tag: 'Already a customer', href: signInHref, text: 'Sign in to SteelWise' },
  ].filter(Boolean);
  return (
    <section className="section">
      <div className="wrap">
        <div className="cta">
          <div style={{ position: 'relative', zIndex: 1 }}>
            <h2>See one of your own orders run through SteelWise.</h2>
            <p className="lead" style={{ color: '#b5c2d0' }}>
              Bring an order you shipped last month. We will walk it through with you: the quote, the job on your machines, the inspection,
              the truck and the invoice.
            </p>
            <div className="btn-row">
              <a className="btn btn-primary" href={demoHref}>
                Book a demo
              </a>
              {SITE.phone ? (
                <a className="btn btn-ghost" href={SITE.phoneHref}>
                  Call {SITE.phone}
                </a>
              ) : (
                <a className="btn btn-ghost" href={signInHref}>
                  Sign in
                </a>
              )}
            </div>
          </div>
          <div className="contact-lines">
            {lines.map((l) => (
              <div key={l.tag}>
                <div className="tag">{l.tag}</div>
                <a href={l.href}>{l.text}</a>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
