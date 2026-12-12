import { redirect } from 'next/navigation';
import { isAdmin } from '@/lib/auth';
import { readManifest, blobEnabled } from '@/lib/storage';
import { SLOTS } from '@/lib/media';
import { listLeads } from '@/lib/leads';
import AdminClient from './AdminClient';
import './admin.css';
import './leads.css';
export const metadata = { title: 'Website admin', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';
export default async function AdminPage() {
  if (!(await isAdmin())) redirect('/admin/login');
  const [manifest, leads] = await Promise.all([readManifest(), listLeads()]);
  return <AdminClient initial={manifest} slots={SLOTS} useBlob={blobEnabled()} initialLeads={leads} />;
}
