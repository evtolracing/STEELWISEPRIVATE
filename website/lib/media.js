/** Every place on the site where the admin can put a picture or a video. */
export const SLOTS = [
  {
    key: 'hero',
    label: 'Home page, top',
    where: 'The large picture or video beside the main headline. While empty, the order steps are shown there instead.',
  },
  {
    key: 'order-board',
    label: 'Orders and the Order Board',
    where: 'Shown with Selling and orders on the home page and the Features page.',
  },
  { key: 'planning', label: 'Planning and scheduling', where: 'Shown with planning on the Features page.' },
  { key: 'shop-floor', label: 'Shop floor', where: 'Shown with the shop floor on the home page and the Features page.' },
  { key: 'inventory', label: 'Inventory and heat traceability', where: 'Shown with inventory on the Features page.' },
  { key: 'quality', label: 'Quality and SPC', where: 'Shown with quality on the Features page.' },
  { key: 'shipping', label: 'Packing, shipping and billing', where: 'Shown with shipping on the Features page.' },
  { key: 'assistant', label: 'AI assistant', where: 'Shown with the AI assistant on the home page and the Features page.' },
  {
    key: 'demo-video',
    label: 'Home page demo video',
    where: 'A large video in its own "See it work" section on the home page. Hidden when empty.',
  },
];
export const SLOT_KEYS = new Set(SLOTS.map((s) => s.key));
export function emptyManifest() {
  return { slots: {}, gallery: [], updatedAt: null };
}
/** The item to show for a slot: the uploaded one, or the built-in default. */
export function slotMedia(m, key) {
  const own = m.slots[key];
  if (own) return own;
  return SLOTS.find((s) => s.key === key)?.fallback ?? null;
}
export function kindFromType(type) {
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  return null;
}
export const ALLOWED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
];
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB
