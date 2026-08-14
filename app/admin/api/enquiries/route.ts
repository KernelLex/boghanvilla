import { NextResponse } from 'next/server'
import { insertRow } from '@/lib/db/turso-http'

// Public on purpose — the venue's website visitors aren't logged in. Now
// same-origin (admin used to be a separate Netlify site), so no CORS
// handling is needed the way it was before.
export async function POST(req: Request) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Honeypot — a hidden field real visitors never fill in.
  if (typeof body.company === 'string' && body.company.trim() !== '') {
    return NextResponse.json({ ok: true })
  }

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim() : ''
  if (!name || !phone || !email) {
    return NextResponse.json({ error: 'name, phone, and email are required' }, { status: 400 })
  }

  const weddingDate = typeof body.weddingDate === 'string' && body.weddingDate ? body.weddingDate : null
  const guestCount = typeof body.guestCount === 'number' && Number.isFinite(body.guestCount) ? body.guestCount : null
  const message = typeof body.message === 'string' && body.message ? body.message : null
  const source = typeof body.source === 'string' && body.source ? body.source : null

  await insertRow('enquiries', { id: crypto.randomUUID(), name, phone, email, weddingDate, guestCount, message, source })

  return NextResponse.json({ ok: true })
}
