import Link from 'next/link'
import { query } from '@/lib/db/turso-http'

async function getStats() {
  const rows = await query('SELECT contacted FROM enquiries')
  return { enquiryCount: rows.length, newCount: rows.filter((r) => !r.contacted).length }
}

export default async function DashboardHome() {
  const stats = await getStats()

  return (
    <div>
      <h1 className="mb-6 text-2xl font-semibold text-neutral-900">Dashboard</h1>

      <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Link href="/admin/enquiries" className="rounded-lg border border-black/10 bg-white p-5 hover:border-[var(--color-accent)]">
          <p className="text-3xl font-semibold text-neutral-900">{stats.enquiryCount}</p>
          <p className="text-sm text-neutral-500">Total Enquiries</p>
        </Link>
        <Link href="/admin/enquiries" className="rounded-lg border border-black/10 bg-white p-5 hover:border-[var(--color-accent)]">
          <p className="text-3xl font-semibold text-neutral-900">{stats.newCount}</p>
          <p className="text-sm text-neutral-500">Not Yet Contacted</p>
        </Link>
      </div>

      <p className="text-sm text-neutral-500">
        Use <strong>Create Blog</strong> to write a new post, <strong>Edit Website</strong> to click
        and edit the home page as it actually looks, or <strong>All Pages</strong> in the sidebar for
        everything else — venues, room types, FAQ, location pages, about, and site settings.
      </p>
    </div>
  )
}
