import { Public_Sans } from 'next/font/google';
import './globals.css';
import { SITE } from '@/lib/site';

const sans = Public_Sans({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });

const title = 'SteelWise | Software that runs your steel service center';
const description =
  'SteelWise is one system for steel service centers: quotes, orders, planning, the shop floor, inventory with heat traceability, quality and SPC, shipping, billing and an AI assistant.';

export const metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: title, template: '%s | SteelWise' },
  description,
  applicationName: 'SteelWise',
  icons: { icon: '/img/steelwise-mark.svg', apple: '/img/steelwise-mark.svg' },
  openGraph: { type: 'website', siteName: 'SteelWise', url: SITE.url, title, description: SITE.tagline },
};

export const viewport = { themeColor: '#0c1520' };

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={sans.variable}>
      <body>{children}</body>
    </html>
  );
}
