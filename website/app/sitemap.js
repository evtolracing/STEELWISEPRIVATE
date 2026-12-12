import { SITE } from '@/lib/site';

export default function sitemap() {
  return ['', '/features', '/contact'].map((p) => ({ url: SITE.url + p, changeFrequency: 'monthly' }));
}
