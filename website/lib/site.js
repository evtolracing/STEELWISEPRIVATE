/**
 * Contact details and links shown on the site. Each one can be set in the hosting settings
 * (Vercel > Project > Settings > Environment Variables) without changing the code.
 * A phone number or email that is not set is simply not shown.
 */
const phone = (process.env.NEXT_PUBLIC_CONTACT_PHONE || '').trim();

export const SITE = {
  name: 'SteelWise',
  company: process.env.NEXT_PUBLIC_COMPANY_NAME || 'SteelWise',
  url: (process.env.NEXT_PUBLIC_SITE_URL || 'https://steelwise-website.vercel.app').replace(/\/$/, ''),
  phone,
  phoneHref: phone ? `tel:+1${phone.replace(/[^0-9]/g, '').replace(/^1(?=\d{10}$)/, '')}` : '',
  email: (process.env.NEXT_PUBLIC_CONTACT_EMAIL || '').trim(),
  /** Where "Sign in" goes: the SteelWise app itself. */
  appUrl: (process.env.NEXT_PUBLIC_APP_URL || 'https://steelwise-kappa.vercel.app').replace(/\/$/, ''),
  tagline: 'One system for a steel service center, from the first quote to the last payment.',
};

/** Where every Book a demo button goes: the request form on the contact page. */
export const demoHref = '/contact#demo';

/** Where Sign in goes. */
export const signInHref = `${SITE.appUrl}/login`;

/** A short "please call us" ending for error messages, or a plain retry ask when no phone is set. */
export const reachUs = () => (SITE.phone ? ` Please call us at ${SITE.phone}.` : ' Please try again in a few minutes.');
