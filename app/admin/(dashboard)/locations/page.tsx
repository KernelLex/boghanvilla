import Link from 'next/link'
import { query } from '@/lib/db/turso-http'

interface LocationRow {
  id: string
  slug: string
  h1: string
  is_pillar: number
}

export default async function LocationsPage() {
  const rows = (await query('SELECT id, slug, h1, is_pillar FROM location_pages')) as unknown as LocationRow[]

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-neutral-900">Location Pages</h1>
        <Link href="/admin/locations/new" className="rounded bg-[var(--color-accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--color-accent-dark)]">
          + New Location Page
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">No location pages yet.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-black/10 bg-white">
          {rows.map((l, i) => (
            <Link
              key={l.id} href={`/admin/locations/${l.id}`}
              className={`flex items-center justify-between px-4 py-3 text-sm hover:bg-neutral-50 ${i > 0 ? 'border-t border-black/5' : ''}`}
            >
              <span className="font-medium text-neutral-900">{l.h1}</span>
              <span className="text-neutral-500">/{l.slug}/{l.is_pillar ? ' · pillar' : ''}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
