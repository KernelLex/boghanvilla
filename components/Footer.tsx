import Link from 'next/link'
import type { SiteSettings } from '@/lib/content/siteSettings'

const EXPLORE_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/about/', label: 'About' },
  { href: '/venues/', label: 'Celebration Spaces' },
  { href: '/luxury-stays/', label: 'Luxury Stays' },
  { href: '/gallery/', label: 'Gallery' },
  { href: '/blog/', label: 'Blog' },
  { href: '/faq/', label: 'FAQs' },
  { href: '/contact/', label: 'Contact' },
]

const linkStyle: React.CSSProperties = {
  fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '0.85rem',
  color: 'rgba(255,255,255,0.75)', textDecoration: 'none',
}

// Ivory, not the muted peach (--color-gold) used for labels on light pages:
// on this deep-peach footer that peach all but disappeared.
const labelStyle: React.CSSProperties = {
  fontFamily: 'var(--font-sans)', fontWeight: 600, fontSize: '0.7rem', letterSpacing: '0.2em',
  textTransform: 'uppercase', color: 'var(--color-surface)',
}

export function Footer({ settings }: { settings: SiteSettings }) {
  const telHref = `tel:+${settings.phone.replace(/[^0-9]/g, '')}`

  return (
    <footer style={{ background: 'var(--color-accent-deep)', color: '#fff', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
      <div style={{
        maxWidth: '84rem', margin: '0 auto', padding: 'clamp(2.5rem, 5.5vh, 4rem) clamp(1.25rem, 4vw, 2.5rem) clamp(2rem, 4.5vh, 3rem)',
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '2.5rem 2rem',
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <span className="font-display" style={{ fontSize: '1.5rem', fontStyle: 'italic', fontWeight: 500 }}>Bougainvil&rsquo;La</span>
          <p style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '0.85rem', lineHeight: 1.7, color: 'rgba(255,255,255,0.65)', maxWidth: '20rem', margin: 0 }}>
            {settings.footerTagline}
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <span style={labelStyle}>Explore</span>
          {EXPLORE_LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="footer-link" style={linkStyle}>{l.label}</Link>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <span style={labelStyle}>Contact</span>
          {/* settings.mapsUrl is a maps.app.goo.gl short link — great for
              "open in Google Maps" but Google's redirect chain refuses to
              load inside an iframe. The embed below queries by address
              instead (no API key needed for this basic form); the short
              link is still what clicking through or "Get Directions" opens. */}
          <a
            href={settings.mapsUrl} target="_blank" rel="noopener noreferrer"
            style={{ display: 'block', borderRadius: '4px', overflow: 'hidden', border: '1px solid rgba(255,255,255,0.2)', lineHeight: 0 }}
          >
            <iframe
              src={`https://www.google.com/maps?q=${encodeURIComponent(settings.address)}&output=embed`}
              width="100%" height="150" title="Map to Bougainvil'La"
              loading="lazy" style={{ display: 'block', border: 0, pointerEvents: 'none' }}
            />
          </a>
          <a href={settings.mapsUrl} target="_blank" rel="noopener noreferrer" className="footer-link" style={{ ...linkStyle, lineHeight: 1.6 }}>{settings.address}</a>
          <a href={telHref} className="footer-link" style={linkStyle}>{settings.phone}</a>
          <a href={`mailto:${settings.email}`} className="footer-link" style={linkStyle}>{settings.email}</a>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <span style={labelStyle}>Follow Us</span>
          <a href={settings.instagramUrl} target="_blank" rel="noopener noreferrer" className="footer-link" style={linkStyle}>
            Instagram &mdash; {settings.instagramHandle}
          </a>
        </div>
      </div>

      <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', padding: '1.5rem clamp(1.25rem, 4vw, 2.5rem)', textAlign: 'center' }}>
        <span style={{ fontFamily: 'var(--font-sans)', fontWeight: 300, fontSize: '0.72rem', letterSpacing: '0.02em', color: 'rgba(255,255,255,0.72)' }}>
          © {new Date().getFullYear()} Bougainvil&rsquo;La. All rights reserved.
        </span>
      </div>

      <style>{`
        .footer-link { transition: color 0.25s ease; }
        .footer-link:hover { color: #fff; }
      `}</style>
    </footer>
  )
}
