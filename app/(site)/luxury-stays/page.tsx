import type { Metadata } from 'next'
import { getRoomTypes } from '@/lib/content/roomTypes'
import { PageHeader } from '@/components/PageHeader'
import { Reveal } from '@/components/Reveal'
import { EditBridge } from '@/components/EditBridge'

export const metadata: Metadata = {
  title: "Luxury Stays | Bougainvil'La — Accommodation for 100 Guests",
  description:
    "18 beautifully appointed rooms at Bougainvil'La comfortably host up to 100 guests, including a Bridal Suite, Groom's Suite, Luxury Family Rooms and Dormitories.",
}

export default async function LuxuryStaysPage() {
  const rooms = await getRoomTypes()
  // The Groom's Suite four-poster bed — richer color story than the Bridal
  // Suite's mostly-white bedding (warm wood tones, a glimpse of the hand-
  // painted peacock mural, golden curtains). Every room photo is portrait
  // (no landscape ones exist) and relying on object-fit: cover's live crop
  // of the full portrait source kept landing awkwardly (lots of blank
  // ceiling), so this is a hand-picked 2000x769 landscape crop of the same
  // photo instead — full canopy frame, headboard, pillows, and window all
  // actually composed together, not just whatever a percentage-based
  // position happened to catch. Re-derive with the same crop rectangle
  // (left 0, top 950, 2000x769) from the source if a different pick is
  // ever needed: public/images/rooms/grooms-suite/001.webp.
  const headerImage = '/images/rooms/grooms-suite/001-banner.webp'

  return (
    <main>
      <EditBridge />
      <PageHeader
        eyebrow="Luxury Stays"
        title="Stay Together. Celebrate Longer."
        image={headerImage}
      />

      <Reveal>
      <section style={{ background: 'var(--color-surface)', padding: 'clamp(2.25rem, 5vh, 3.25rem) clamp(1.25rem, 5vw, 3rem)' }}>
        <div style={{ maxWidth: '52rem', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <p style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '1.02rem', lineHeight: 1.8, color: 'var(--color-ink-soft)', margin: 0 }}>
            Some of the most cherished wedding memories happen long after the ceremonies
            end—late-night conversations, laughter with loved ones, getting ready together, and
            waking up surrounded by family and friends. At Bougainvil&rsquo;La, your celebration
            doesn&rsquo;t end when the music does.
          </p>
          <p style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '1.02rem', lineHeight: 1.8, color: 'var(--color-ink-soft)', margin: 0 }}>
            Our thoughtfully designed luxury accommodation allows your closest family and guests
            to stay right where the celebrations unfold, creating a seamless destination wedding
            experience without ever having to leave the venue.
          </p>
          <p style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '1.02rem', lineHeight: 1.8, color: 'var(--color-ink-soft)', margin: 0 }}>
            Featuring <strong>18 beautifully appointed rooms</strong>, our accommodation
            comfortably hosts <strong>up to 100 guests</strong>, ensuring everyone enjoys the same
            warmth, comfort, and hospitality throughout their stay.
          </p>
        </div>

        <div style={{ maxWidth: '52rem', margin: '2.5rem auto 0' }}>
          <span style={{ display: 'block', fontFamily: 'var(--font-sans)', fontWeight: 500, fontSize: '0.7rem', letterSpacing: '0.2em', textTransform: 'uppercase', color: 'var(--color-gold-deep)', marginBottom: '1rem' }}>
            At a Glance
          </span>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--color-line)' }}>
                {['Room Type', 'Quantity', 'Capacity per Room'].map((h) => (
                  <th key={h} style={{ fontFamily: 'var(--font-sans)', fontWeight: 500, fontSize: '0.68rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--color-gold-deep)', padding: '0.75rem 0.5rem' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rooms.map((r) => (
                <tr key={r.name} style={{ borderBottom: '1px solid var(--color-line)' }}>
                  <td style={{ fontFamily: 'var(--font-sans)', fontWeight: 400, fontSize: '0.92rem', color: 'var(--color-ink)', padding: '0.75rem 0.5rem' }}>{r.name}</td>
                  <td style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '0.92rem', color: 'var(--color-ink-soft)', padding: '0.75rem 0.5rem' }}>{r.quantity}</td>
                  <td style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '0.92rem', color: 'var(--color-ink-soft)', padding: '0.75rem 0.5rem' }}>{r.capacity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </Reveal>

      {rooms.map((r, i) => (
        <Reveal key={r.id}>
          <section style={{
            background: i % 2 === 0 ? 'var(--color-surface-2)' : 'var(--color-surface)',
            borderTop: '1px solid var(--color-line)',
          }}>
            <div style={{
              maxWidth: '84rem', margin: '0 auto', padding: 'clamp(2.25rem, 5vh, 3.25rem) clamp(1.25rem, 5vw, 3rem)',
              display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 'clamp(2rem, 5vw, 4rem)',
              alignItems: 'center',
            }}>
              {r.photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={r.photo}
                  alt={r.name}
                  data-edit-field={`roomType:${r.id}.photo`} data-edit-type="image" data-edit-value={r.photo}
                  style={{ order: i % 2 === 0 ? 1 : 0, width: '100%', height: 'auto', display: 'block' }}
                />
              ) : (
                <div style={{
                  order: i % 2 === 0 ? 1 : 0, width: '100%', height: 'clamp(240px, 34vh, 380px)',
                  background: 'linear-gradient(155deg, var(--color-surface-2), var(--color-surface-3) 140%)',
                }} />
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <h2 className="font-display" data-edit-field={`roomType:${r.id}.name`} data-edit-value={r.name} style={{ fontWeight: 500, fontSize: '1.5rem', color: 'var(--color-ink)', margin: 0 }}>{r.name}</h2>
                <p data-edit-field={`roomType:${r.id}.description`} data-edit-value={r.description} style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '1rem', lineHeight: 1.75, color: 'var(--color-ink-soft)', margin: 0 }}>{r.description}</p>
              </div>
            </div>
          </section>
        </Reveal>
      ))}
    </main>
  )
}
