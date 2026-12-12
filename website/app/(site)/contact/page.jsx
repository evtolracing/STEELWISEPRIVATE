import Icon from '@/components/Icon';
import DemoForm from '@/components/DemoForm';
import { SITE, signInHref } from '@/lib/site';

export const metadata = { title: 'Contact', description: 'Book a SteelWise demo, or sign in to SteelWise.' };

export default function ContactPage() {
  const cards = [
    SITE.phone && { icon: 'phone', title: 'Call', href: SITE.phoneHref, text: SITE.phone },
    SITE.email && { icon: 'mail', title: 'Email', href: `mailto:${SITE.email}`, text: SITE.email },
    { icon: 'portal', title: 'Already a customer?', href: signInHref, text: 'Sign in to SteelWise' },
  ].filter(Boolean);
  return (
    <>
      <section className="page-hero">
        <div className="wrap">
          <div className="eyebrow">Contact</div>
          <h1>Let&apos;s run one of your orders together.</h1>
          <p className="lead">
            Send a demo request below and we will set up a demo around the steel you stock and the work your shop does.
          </p>
        </div>
      </section>
      <section className="section">
        <div className="wrap">
          <div className="card demo-card" id="demo">
            <h3>Book a demo</h3>
            <p>Tell us a little about your company. If you have a recent order, bring it and we will walk it through SteelWise with you.</p>
            <DemoForm />
          </div>
          <div className={`cards${cards.length === 1 ? ' one' : cards.length === 2 ? ' two' : ''} contact-cards`} style={{ marginTop: 22 }}>
            {cards.map((c) => (
              <div className="card" key={c.title}>
                <div className="icon">
                  <Icon name={c.icon} />
                </div>
                <h3>{c.title}</h3>
                <p>
                  <a href={c.href}>{c.text}</a>
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
