import Link from 'next/link'
import { query } from '@/lib/db/turso-http'

interface BlogRow {
  id: string
  title: string
  published_at: number
  status: 'draft' | 'published'
}

export default async function BlogPage() {
  const rows = (await query('SELECT id, title, published_at, status FROM blog_posts ORDER BY published_at DESC')) as unknown as BlogRow[]

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-neutral-900">Blog</h1>
        <Link href="/admin/blog/new" className="rounded bg-[var(--color-accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--color-accent-dark)]">
          + New Post
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">No blog posts yet.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-black/10 bg-white">
          {rows.map((p, i) => (
            <Link
              key={p.id} href={`/admin/blog/${p.id}`}
              className={`flex items-center justify-between px-4 py-3 text-sm hover:bg-neutral-50 ${i > 0 ? 'border-t border-black/5' : ''}`}
            >
              <span className="font-medium text-neutral-900">{p.title}</span>
              <span className="flex items-center gap-2 text-neutral-500">
                {new Date(p.published_at * 1000).toLocaleDateString()}
                <span className={`rounded px-1.5 py-0.5 text-xs ${p.status === 'published' ? 'bg-green-100 text-green-800' : 'bg-neutral-100 text-neutral-600'}`}>
                  {p.status}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
