import { getImage } from '@/lib/images'
import { NextResponse } from 'next/server'

// Public on purpose (no auth check) — these images are embedded directly
// in the public site's pages, so they need to be fetchable by anyone, not
// just logged-in admins.
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const image = await getImage(key)
  if (!image) return new NextResponse('Not found', { status: 404 })

  return new NextResponse(image.data, {
    headers: {
      'Content-Type': image.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}
