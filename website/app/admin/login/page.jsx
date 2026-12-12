import { redirect } from 'next/navigation';
import { isAdmin, adminConfigured } from '@/lib/auth';
import LoginForm from './LoginForm';
import '../admin.css';
export const metadata = { title: 'Admin sign in', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';
export default async function LoginPage() {
  if (await isAdmin()) redirect('/admin');
  return (
    <div className="admin-login">
      <div className="admin-login-box">
        <img src="/img/steelwise-mark.svg" alt="" width={56} height={56} />
        <h1>SteelWise website admin</h1>
        {adminConfigured() ? (
          <LoginForm />
        ) : (
          <p className="admin-error">
            The admin password has not been set up on this website yet. Add ADMIN_PASSWORD in the hosting settings.
          </p>
        )}
      </div>
    </div>
  );
}
