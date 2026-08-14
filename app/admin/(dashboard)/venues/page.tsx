import Link from 'next/link'
import { query } from '@/lib/db/turso-http'

interface VenueRow {
  id: string
  name: string
  tagline: string
}

export default async function VenuesPage() {
  const rows = (await query('SELECT id, name, tagline FROM venues ORDER BY "order"')) as unknown as VenueRow[]

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-neutral-900">Venues</h1>
        <Link href="/admin/venues/new" className="rounded bg-[var(--color-accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--color-accent-dark)]">
          + New Venue
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">No venues yet.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-black/10 bg-white">
          {rows.map((v, i) => (
            <Link
              key={v.id} href={`/admin/venues/${v.id}`}
              className={`flex items-center justify-between px-4 py-3 text-sm hover:bg-neutral-50 ${i > 0 ? 'border-t border-black/5' : ''}`}
            >
              <span className="font-medium text-neutral-900">{v.name}</span>
              <span className="text-neutral-500">{v.tagline}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
