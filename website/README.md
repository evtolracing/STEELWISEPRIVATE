# SteelWise website

The public marketing site for SteelWise: home page, features, contact with a Book a demo form, and an admin page.
It is its own Next.js app (JavaScript, no TypeScript) and its own Vercel project, with Root Directory `website`.
It is built the same way as the SignWise website.

- Public pages: `/`, `/features`, `/contact`. No sign-in needed.
- Book a demo: the form on `/contact#demo` saves each request, scrambled, in Vercel Blob. They are listed on `/admin`.
- Admin: `/admin` (password in `ADMIN_PASSWORD`). Lists demo requests, and puts your own pictures and videos on the pages.
  Until a picture is uploaded, each spot shows a built-in drawing or an icon card.
- Sign in: every Sign in link goes to the SteelWise app (`NEXT_PUBLIC_APP_URL` + `/login`).

Settings (Vercel > Project > Settings > Environment Variables), all listed in `.env.example`:
`ADMIN_PASSWORD`, `SESSION_SECRET`, `BLOB_READ_WRITE_TOKEN`, and optionally `NEXT_PUBLIC_CONTACT_PHONE`,
`NEXT_PUBLIC_CONTACT_EMAIL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_COMPANY_NAME`, and the
Resend settings for an email on each demo request. A phone number or email that is not set is not shown anywhere.

Run locally: `npm install`, then `ADMIN_PASSWORD=... npm run dev`. Without Blob, uploads and demo requests go to `data/`.

Check: `npm run build && npm test` starts the built site and checks the pages, the demo form and the admin lock.
