'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { SiteSettings } from '@/lib/content/siteSettings'

// Secret entry point to the admin: click the wordmark 5 times in quick
// succession. Not real security (the admin's own login is) — just keeps the
// admin from being an obvious thing casual visitors stumble onto.
const SECRET_CLICKS = 5
const SECRET_WINDOW_MS = 1500
const ADMIN_PATH = '/admin/'

// The bar tucks away while the visitor scrolls down past this point, and
// comes back on any scroll up. It's transparent, so tucking it keeps its text
// from sitting on top of the page's own text while reading.
const TUCK_AFTER_PX = 160
const SCROLL_NOISE_PX = 6

const NAV_LINKS = [
  { href: '/about/', label: 'About' },
  { href: '/venues/', label: 'Celebration Spaces' },
  { href: '/luxury-stays/', label: 'Luxury Stays' },
  { href: '/luxury-wedding-venue-south-bangalore/', label: 'Locations' },
  { href: '/gallery/', label: 'Gallery' },
  { href: '/blog/', label: 'Blog' },
  { href: '/faq/', label: 'FAQ' },
  { href: '/contact/', label: 'Contact' },
]

const trimSlash = (path: string) => path.replace(/\/+$/, '') || '/'

/** A link is current on its own page and on the pages under it (a blog post, a venue). */
function isCurrent(pathname: string, href: string) {
  const here = trimSlash(pathname)
  const target = trimSlash(href)
  return here === target || here.startsWith(`${target}/`)
}

/** `bar`: on the transparent bar, over any page. `panel`: inside the dark mobile menu. */
function CTAButtons({ variant, settings }: { variant: 'bar' | 'panel'; settings: SiteSettings }) {
  const compact = variant === 'bar'
  const pad = compact ? '0.55rem 0.85rem' : '0.85rem 1.7rem'
  const size = compact ? '0.66rem' : '0.75rem'
  const tracking = compact ? '0.08em' : '0.14em'
  const mailto = `mailto:${settings.email}?subject=${encodeURIComponent(settings.bookTourEmailSubject)}`
  return (
    <div style={{ display: 'flex', flexDirection: compact ? 'row' : 'column', flexWrap: 'wrap', gap: compact ? '0.6rem' : '0.9rem' }}>
      <a href={mailto} className="btn-press" style={{
        fontFamily: 'var(--font-sans)', fontWeight: 700, fontSize: size, letterSpacing: tracking,
        textTransform: 'uppercase', color: '#fff', background: 'var(--color-accent-deep)',
        textDecoration: 'none', padding: pad, textAlign: 'center', whiteSpace: 'nowrap',
      }}>
        Book a Venue Tour
      </a>
      <a href="/brochure.pdf" className={compact ? 'btn-press nav-ink nav-ink-box' : 'btn-press'} style={{
        fontFamily: 'var(--font-sans)', fontWeight: 700, fontSize: size, letterSpacing: tracking,
        textTransform: 'uppercase', color: '#fff', background: 'transparent',
        textDecoration: 'none', padding: pad, textAlign: 'center', whiteSpace: 'nowrap',
        border: compact ? undefined : '1px solid var(--color-gold)',
      }}>
        Download Brochure
      </a>
    </div>
  )
}

export function Navigation({ settings }: { settings: SiteSettings }) {
  const pathname = usePathname() ?? '/'
  const [open, setOpen] = useState(false)
  const [tucked, setTucked] = useState(false)
  const logoClickCount = useRef(0)
  const logoLastClickAt = useRef(0)

  function handleLogoClick(e: React.MouseEvent) {
    const now = Date.now()
    logoClickCount.current = now - logoLastClickAt.current > SECRET_WINDOW_MS ? 1 : logoClickCount.current + 1
    logoLastClickAt.current = now

    if (logoClickCount.current >= SECRET_CLICKS) {
      logoClickCount.current = 0
      e.preventDefault()
      window.location.href = ADMIN_PATH
    }
  }

  // Tuck on scroll down, show on scroll up. Read once per frame, and only
  // after a real movement, so momentum jitter doesn't flicker the bar.
  useEffect(() => {
    let lastY = window.scrollY
    let frame = 0
    const update = () => {
      frame = 0
      const y = window.scrollY
      if (Math.abs(y - lastY) < SCROLL_NOISE_PX) return
      setTucked(y > lastY && y > TUCK_AFTER_PX)
      lastY = y
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])

  // A new page starts with the bar showing and the menu closed.
  useEffect(() => { setTucked(false); setOpen(false) }, [pathname])

  const linkStyle: React.CSSProperties = {
    fontFamily: 'var(--font-sans)', fontWeight: 700, fontSize: '0.72rem', letterSpacing: '0.07em',
    textTransform: 'uppercase', textDecoration: 'none', whiteSpace: 'nowrap',
  }

  return (
    // Transparent over every page. The text stays legible over dark photos
    // and light paper alike by being white with a thin dark outline (.nav-ink
    // below), rather than by putting a tinted bar behind it.
    <header className="site-header" data-open={open} data-tucked={tucked && !open}>
      <div style={{
        maxWidth: '88rem', margin: '0 auto', padding: '0.75rem clamp(1.25rem, 4vw, 2.75rem)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1.5rem',
      }}>
        <Link href="/" onClick={handleLogoClick} style={{ display: 'flex', alignItems: 'center', flexShrink: 0, textDecoration: 'none' }} aria-label="Bougainvil'La — Home">
          <span className="font-display nav-ink" style={{ fontStyle: 'italic', fontWeight: 700, fontSize: '1.35rem' }}>
            Bougainvil&rsquo;La
          </span>
        </Link>

        <nav style={{ display: 'flex', gap: 'clamp(0.6rem, 1.2vw, 1.1rem)', flexWrap: 'nowrap', justifyContent: 'flex-end' }} className="nav-links-desktop">
          {NAV_LINKS.map((l) => (
            <Link
              key={l.href} href={l.href} style={linkStyle} className="nav-ink nav-link"
              aria-current={isCurrent(pathname, l.href) ? 'page' : undefined}
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="nav-cta-desktop">
          <CTAButtons variant="bar" settings={settings} />
        </div>

        <button
          onClick={() => setOpen((v) => !v)}
          aria-label="Toggle menu"
          aria-expanded={open}
          className="nav-menu-button nav-ink nav-ink-box"
          style={{ display: 'none', background: 'none', padding: '0.5rem 0.7rem', cursor: 'pointer', flexShrink: 0 }}
        >
          <span style={{ fontFamily: 'var(--font-sans)', fontWeight: 700, fontSize: '0.7rem', letterSpacing: '0.14em', textTransform: 'uppercase' }}>
            {open ? 'Close' : 'Menu'}
          </span>
        </button>
      </div>

      {open && (
        <div className="nav-mobile-panel" style={{
          padding: '0.75rem clamp(1.25rem, 4vw, 2.5rem) 1.75rem',
          display: 'flex', flexDirection: 'column', gap: '0.85rem',
        }}>
          {NAV_LINKS.map((l) => (
            <Link
              key={l.href} href={l.href} className="nav-panel-link font-display"
              style={{ fontStyle: 'italic', fontWeight: 500, fontSize: '1.55rem', lineHeight: 1.15, color: '#fff', textDecoration: 'none' }}
              aria-current={isCurrent(pathname, l.href) ? 'page' : undefined}
              onClick={() => setOpen(false)}
            >
              {l.label}
            </Link>
          ))}
          <div style={{ marginTop: '0.5rem' }}>
            <CTAButtons variant="panel" settings={settings} />
          </div>
        </div>
      )}

      <style>{`
        .site-header {
          position: fixed; top: 0; left: 0; right: 0; z-index: 100;
          transition: transform 0.45s var(--ease-arch), background-color 0.3s ease;
        }
        .site-header[data-tucked="true"] { transform: translateY(-110%); }
        /* Keyboard users tabbing into a tucked bar get it back. */
        .site-header:focus-within { transform: none; }
        /* Open menu: the bar and the panel under it read as one dark sheet. */
        .site-header[data-open="true"] { background: var(--color-ink); }

        /* White type with a thin ink outline: legible on dark photos and on
           light paper alike. A 2px stroke painted under the fill
           (paint-order), so its outer 1px shows as an even edge and the white
           letters keep their full width. */
        .nav-ink {
          --nav-outline: rgba(22, 12, 18, 0.8);
          color: #fff;
          -webkit-text-stroke: 2px var(--nav-outline);
          paint-order: stroke fill;
          text-shadow: 0 1px 3px rgba(22, 12, 18, 0.3);
        }
        /* Outlined boxes (brochure, menu) get the same white-on-ink edge. */
        .nav-ink-box {
          border: 1px solid #fff;
          box-shadow: 0 0 0 1px var(--nav-outline), inset 0 0 0 1px var(--nav-outline);
        }

        .nav-link { position: relative; }
        .nav-link::after {
          content: ''; position: absolute; left: 0; right: 0; bottom: -5px; height: 2px;
          background: #fff; box-shadow: 0 0 0 1px var(--nav-outline);
          transform: scaleX(0); transform-origin: left center;
          transition: transform 0.35s var(--ease-arch);
        }
        .nav-link:hover::after, .nav-link:focus-visible::after, .nav-link[aria-current="page"]::after {
          transform: scaleX(1);
        }
        .nav-panel-link[aria-current="page"] { color: var(--color-accent) !important; }

        @media (prefers-reduced-motion: reduce) {
          .site-header, .nav-link::after { transition: none; }
        }
        @media (max-width: 1240px) {
          .nav-links-desktop, .nav-cta-desktop { display: none !important; }
          .nav-menu-button { display: inline-flex !important; }
        }
        @media (min-width: 1241px) {
          .nav-mobile-panel { display: none !important; }
        }
      `}</style>
    </header>
  )
}
