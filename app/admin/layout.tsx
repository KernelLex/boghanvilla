import type { Metadata } from 'next'
import './globals.css'

// Every admin page reads/writes live data on every request and sits behind
// an auth session check — never safe to let Cloudflare's edge cache a
// response here (see app/(site)/layout.tsx's comment for the incident this
// guards against on the public site).
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: "Bougainvil'La Admin",
  description: "Bougainvil'La CMS admin — content, blog, and enquiries.",
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
