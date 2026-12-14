'use client'

import { useEffect, useRef, useState } from 'react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import type { HomeContent } from '@/lib/content/home'
import scene from '@/lib/data/landing-scene.json'
import sequence from '@/lib/data/landing-sequence.json'
import { createFrameSequence } from '@/lib/frameSequence'

gsap.registerPlugin(ScrollTrigger)

// The home page's landing: the drone shot over the floating mandap, rebuilt as a 3D scene
// that the scroll flies the camera through, along the drone's own path, with the opening
// copy scrolling over it in three moments —
//   1. wordmark            over the lit mandap, close up
//   2. "The Venue"          as the camera orbits and pulls back
//   3. the intro            as it rises over the arches
// — then the misty finale plays out under nothing but a fade into the next section.
//
// How fast the camera flies per pixel of scroll comes from the section's length, which
// is set by the moments in it (CSS below: .landing-moment heights + the gaps + tail).
// Add or remove a moment and the flight re-times itself to the new length; nothing in
// the JS needs to change.
//
// The frames are built by scripts/extract-frames.sh and the scene from them by
// scripts/landing-scene/build.sh; lib/frameSequence.ts flies it, lib/sceneRenderer.ts draws it.

const BASE = '/images/landing'
type Variant = 'wide' | 'tall'

// A portrait screen at least as narrow as the tall set's 9:16 crop gets the tall set:
// that crop already holds every pixel such a screen would show of the full frame, at a
// third of the bytes. The same query picks the poster in CSS and the frames in JS, so
// the poster and the canvas over it always match.
const TALL_QUERY = `(max-aspect-ratio: ${sequence.tall.width}/${sequence.tall.height})`

const frameName = (index: number) => String(index + 1).padStart(3, '0')

function Rule() {
  return <span aria-hidden className="landing-rule" />
}

export function Hero({ content }: { content: HomeContent }) {
  const sectionRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [variant, setVariant] = useState<Variant | null>(null)
  const [scrub, setScrub] = useState(false)
  const [ready, setReady] = useState(false)

  // Decide once whether to scrub at all, and track which frame set fits the screen.
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
    // Reduced motion: the camera flying is exactly the kind of large motion it asks to
    // avoid. Save-Data: ~7-13 MB of frames is what it asks to avoid. Both keep the
    // poster, with the same copy over it.
    setScrub(!reduce && !saveData)

    const tall = window.matchMedia(TALL_QUERY)
    const pick = () => setVariant(tall.matches ? 'tall' : 'wide')
    pick()
    tall.addEventListener('change', pick)
    return () => tall.removeEventListener('change', pick)
  }, [])

  // The scrub itself: scroll position across the section -> camera position in the scene.
  useEffect(() => {
    const section = sectionRef.current
    const canvas = canvasRef.current
    if (!scrub || !variant || !section || !canvas) return

    const player = createFrameSequence({
      canvas,
      frameCount: sequence.frameCount,
      keyEvery: sequence.keyEvery,
      frameWidth: sequence[variant].width,
      frameUrl: (i) => `${BASE}/${variant}/${frameName(i)}.avif`,
      scene,
      depthUrl: `${BASE}/depth.bin`,
      onReady: () => setReady(true),
      onUnsupported: () => { setReady(false); setScrub(false) },
    })

    const playhead = { frame: 0 }
    const tween = gsap.to(playhead, {
      frame: sequence.frameCount - 1,
      ease: 'none',
      // The sticky stage is pinned for exactly this range, so the flight runs start to
      // end while it's on screen. No scrub lag here: the player eases the camera itself,
      // so a lag on top would only add drag.
      scrollTrigger: { trigger: section, start: 'top top', end: 'bottom bottom', scrub: true },
      onUpdate: () => player.seek(playhead.frame),
    })
    player.seek(playhead.frame)

    return () => {
      tween.scrollTrigger?.kill()
      tween.kill()
      player.destroy()
      setReady(false)
    }
  }, [scrub, variant])

  // Copy: the wordmark settles in on load, and each moment fades as it crosses the
  // screen, so text never sits at full strength under the nav or half off-screen.
  useEffect(() => {
    const section = sectionRef.current
    if (!section) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const ctx = gsap.context(() => {
      // Ivory rises from the bottom over the last half-screen of the video, so the
      // landing hands over to the next section instead of ending in a hard edge.
      gsap.fromTo('.landing-curtain', { opacity: 0 }, {
        opacity: 1, ease: 'none',
        scrollTrigger: { trigger: section, start: 'bottom 150%', end: 'bottom bottom', scrub: true },
      })

      if (reduce) return

      // Load animation on the inner elements, scroll fade on their containers: two
      // tweens on one element's opacity would each overwrite the other's start value.
      gsap.timeline({ defaults: { ease: 'expo.out' } })
        .from('.landing-eyebrow', { opacity: 0, y: 14, duration: 0.9 }, 0.35)
        .from('.landing-wordmark', { opacity: 0, y: 28, duration: 1.2 }, 0.45)
        .from('.landing-cue > *', { opacity: 0, duration: 1 }, 1.1)

      gsap.to('.landing-moment--open .landing-copy, .landing-cue', {
        opacity: 0, y: -40, ease: 'none',
        scrollTrigger: { trigger: section, start: 'top top', end: () => `+=${window.innerHeight * 0.45}`, scrub: true },
      })

      // Entrance on the inner wrapper, exit on the outer, each pinned to screen positions
      // rather than to a share of the copy's travel — so tall copy (the intro, on a
      // phone) is gone by the time it reaches the nav, however tall it wraps.
      gsap.utils.toArray<HTMLElement>('.landing-moment--venue .landing-copy, .landing-moment--intro .landing-copy').forEach((copy) => {
        gsap.fromTo(copy.querySelector('.landing-copy-inner'), { opacity: 0, y: 56 }, {
          opacity: 1, y: 0, ease: 'power1.out',
          scrollTrigger: { trigger: copy, start: 'top 92%', end: 'top 55%', scrub: true },
        })
        gsap.to(copy, {
          opacity: 0, y: -40, ease: 'power1.in',
          scrollTrigger: { trigger: copy, start: 'bottom 58%', end: 'bottom 18%', scrub: true },
        })
      })
    }, section)

    return () => ctx.revert()
  }, [])

  return (
    <section ref={sectionRef} className="landing" aria-label="Welcome to Bougainvil'La">
      <div className="landing-track">
        <div className="landing-stage">
          <picture>
            <source media={TALL_QUERY} type="image/avif" srcSet={`${BASE}/tall/poster.avif`} />
            <source media={TALL_QUERY} type="image/webp" srcSet={`${BASE}/tall/poster.webp`} />
            <source type="image/avif" srcSet={`${BASE}/wide/poster.avif`} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="landing-poster"
              src={`${BASE}/wide/poster.webp`}
              alt="Aerial view of the floating mandap at Bougainvil'La, lit in its pool"
              width={sequence.wide.width}
              height={sequence.wide.height}
              fetchPriority="high"
            />
          </picture>
          <canvas ref={canvasRef} className="landing-canvas" data-ready={ready && scrub} aria-hidden />
          <div className="landing-shade" aria-hidden />
          <div className="landing-curtain" aria-hidden />
        </div>
      </div>

      {/* 1 — the wordmark, over the lit mandap */}
      <div className="landing-moment landing-moment--open">
        <div className="landing-copy">
          <div className="landing-copy-inner">
            <p className="landing-eyebrow landing-label">
              <span data-edit-field="home:singleton.heroSubtitleLeft" data-edit-value={content.heroSubtitleLeft}>{content.heroSubtitleLeft}</span>
              <Rule />
              <span data-edit-field="home:singleton.heroSubtitleRight" data-edit-value={content.heroSubtitleRight}>{content.heroSubtitleRight}</span>
            </p>
            <p className="landing-wordmark font-display">Bougainvil&rsquo;La</p>
          </div>
        </div>
        <div className="landing-cue" aria-hidden>
          <span>Scroll</span>
          <span className="landing-cue-line" />
        </div>
      </div>

      {/* 2 — the venue, as the camera orbits and pulls back */}
      <div className="landing-moment landing-moment--venue">
        <div className="landing-copy">
          <div className="landing-copy-inner">
            <p className="landing-label">
              <Rule />
              <span data-edit-field="home:singleton.heroEyebrow" data-edit-value={content.heroEyebrow}>{content.heroEyebrow}</span>
            </p>
            <h1 className="landing-headline font-display" data-edit-field="home:singleton.heroHeadline" data-edit-value={content.heroHeadline}>
              {content.heroHeadline}
            </h1>
            <p className="landing-body" data-edit-field="home:singleton.heroParagraph" data-edit-value={content.heroParagraph}>
              {content.heroParagraph}
            </p>
            <p className="landing-label landing-label--quiet">
              <Rule />
              <span data-edit-field="home:singleton.heroFeatureLine" data-edit-value={content.heroFeatureLine}>{content.heroFeatureLine}</span>
            </p>
          </div>
        </div>
      </div>

      {/* 3 — the intro, as it rises over the arches */}
      <div className="landing-moment landing-moment--intro">
        <div className="landing-copy">
          <div className="landing-copy-inner">
            <h2 className="landing-headline landing-headline--intro font-display" data-edit-field="home:singleton.introHeadline" data-edit-value={content.introHeadline}>
              {content.introHeadline}
            </h2>
            <p className="landing-body" data-edit-field="home:singleton.introParagraph" data-edit-value={content.introParagraph}>
              {content.introParagraph}
            </p>
          </div>
        </div>
      </div>

      {/* The misty finale: no copy, just the video, then the curtain into the next section. */}
      <div className="landing-tail" aria-hidden />

      <style>{`
        .landing {
          position: relative;
          background: var(--color-dark);
          color: #fff;
          /* The copy's scrims spill past the screen edge by design; clip them here so
             they can't widen the page (phones zoom out to fit it). clip, not hidden:
             hidden would make this a scroll container and break the sticky stage. */
          overflow-x: clip;
          --landing-ink: 16, 8, 12; /* the aubergine-black of --color-dark, as RGB for the scrims */
          --landing-peach: oklch(87% 0.06 58);
        }

        /* The stage is pinned behind the moments for the section's whole length. It sits
           in a track spanning the section, so it releases exactly when its bottom meets
           the section's bottom. (Pulling it out of the flow with a negative margin
           instead doesn't work: sticky constrains the margin box, which that collapses,
           so the stage would stay pinned past the end of the section.) lvh, not svh: on
           phones it has to cover the screen when the URL bar hides. */
        .landing-track { position: absolute; inset: 0; z-index: 0; }
        .landing-stage {
          position: sticky; top: 0; overflow: hidden;
          height: 100vh; height: 100lvh;
        }
        .landing-poster, .landing-canvas {
          position: absolute; inset: 0; width: 100%; height: 100%;
          object-fit: cover; object-position: center; display: block;
        }
        .landing-canvas { opacity: 0; transition: opacity 0.5s var(--ease-arch); }
        .landing-canvas[data-ready="true"] { opacity: 1; }

        /* Base legibility: a light overall dim, a deeper fall-off at the foot (where the
           wordmark sits), a little under the nav, and a soft vignette. Each moment's copy
           carries its own local scrim on top of this (.landing-copy-inner::before). */
        .landing-shade {
          position: absolute; inset: 0; pointer-events: none;
          background:
            linear-gradient(to top, rgba(var(--landing-ink), 0.66) 0%, rgba(var(--landing-ink), 0.2) 34%, rgba(var(--landing-ink), 0) 58%),
            linear-gradient(to bottom, rgba(var(--landing-ink), 0.3) 0%, rgba(var(--landing-ink), 0) 22%),
            radial-gradient(ellipse 120% 90% at 50% 45%, rgba(var(--landing-ink), 0) 55%, rgba(var(--landing-ink), 0.3) 100%),
            rgba(var(--landing-ink), 0.1);
        }
        .landing-curtain {
          position: absolute; inset: 0; pointer-events: none; opacity: 0;
          background: linear-gradient(to top, var(--color-surface) 0%, color-mix(in oklch, var(--color-surface) 55%, transparent) 14%, transparent 34%);
        }

        .landing-moment {
          position: relative; z-index: 1;
          min-height: 100vh; min-height: 100svh;
          display: flex;
          padding: clamp(5.5rem, 13vh, 8rem) clamp(1.25rem, 6vw, 5.5rem) clamp(2rem, 8vh, 4.5rem);
        }
        /* The gaps and tail set the pacing: the whole 34 s shot spreads across ~3.5
           screens of scroll (~10 s of footage per screen), slow enough that a wheel
           notch nudges the camera rather than jumping it. */
        .landing-moment--open { align-items: flex-end; justify-content: space-between; gap: 2rem; }
        .landing-moment--venue { align-items: center; margin-top: 38vh; margin-top: 38svh; }
        .landing-moment--intro { align-items: center; justify-content: flex-end; margin-top: 34vh; margin-top: 34svh; }
        .landing-tail { height: 84vh; height: 84svh; }

        /* .landing-copy fades out as it leaves; .landing-copy-inner fades in as it
           arrives (two elements, so the two scroll fades never share one opacity). */
        .landing-copy {
          position: relative; max-width: 36rem;
          text-shadow: 0 1px 2px rgba(var(--landing-ink), 0.3), 0 4px 26px rgba(var(--landing-ink), 0.45);
        }
        .landing-copy-inner {
          position: relative;
          display: flex; flex-direction: column; gap: clamp(1rem, 2.2vh, 1.4rem);
        }
        /* Local scrim, travelling with the copy: a soft dark pool behind the text that
           fades out well before its edges, so it never reads as a box. */
        .landing-copy-inner::before {
          content: ''; position: absolute; z-index: -1; pointer-events: none;
          inset: -38% -32%;
          background: radial-gradient(closest-side, rgba(var(--landing-ink), 0.52), rgba(var(--landing-ink), 0.26) 58%, rgba(var(--landing-ink), 0));
        }
        .landing-moment--open .landing-copy { max-width: none; }
        .landing-moment--open .landing-copy-inner { gap: clamp(0.6rem, 1.6vh, 1rem); }
        .landing-moment--open .landing-copy-inner::before { inset: -45% -20% -30% -25%; }

        .landing-rule { display: inline-block; width: 2.25rem; height: 1px; background: currentColor; opacity: 0.7; }

        .landing-label {
          display: flex; align-items: center; flex-wrap: wrap; gap: 0.85rem; margin: 0;
          font-family: var(--font-sans); font-weight: 600; text-transform: uppercase;
          font-size: clamp(0.7rem, 0.95vw, 0.82rem); letter-spacing: 0.26em;
          color: var(--landing-peach);
        }
        .landing-label--quiet { color: rgba(255, 255, 255, 0.86); letter-spacing: 0.18em; font-weight: 500; }

        .landing-wordmark {
          margin: 0; font-style: italic; font-weight: 500; line-height: 0.92;
          font-size: clamp(3.4rem, 12.5vw, 10.5rem); letter-spacing: -0.01em;
        }
        .landing-headline {
          margin: 0; font-style: italic; font-weight: 500; line-height: 1.07;
          font-size: clamp(2.25rem, 4.4vw, 3.9rem); text-wrap: balance;
        }
        .landing-headline--intro { font-size: clamp(2.05rem, 3.8vw, 3.35rem); }
        .landing-body {
          margin: 0; font-family: var(--font-sans); font-weight: 400;
          font-size: clamp(1rem, 1.2vw, 1.12rem); line-height: 1.75;
          color: rgba(255, 255, 255, 0.92); text-wrap: pretty;
        }

        .landing-cue {
          display: flex; flex-direction: column; align-items: center; gap: 0.75rem; flex-shrink: 0;
          font-family: var(--font-sans); font-weight: 600; font-size: 0.66rem;
          letter-spacing: 0.3em; text-transform: uppercase; color: rgba(255, 255, 255, 0.82);
        }
        .landing-cue-line {
          position: relative; width: 1px; height: 3.25rem; overflow: hidden;
          background: rgba(255, 255, 255, 0.28);
        }
        .landing-cue-line::after {
          content: ''; position: absolute; left: 0; top: 0; width: 1px; height: 40%;
          background: #fff; animation: landing-cue 2.2s var(--ease-film) infinite;
        }
        @keyframes landing-cue {
          from { transform: translateY(-100%); }
          to { transform: translateY(250%); }
        }

        /* Below the nav's desktop breakpoint the sticky "Book / Brochure" bar covers the
           foot of the screen; keep the wordmark clear of it. */
        @media (max-width: 1240px) {
          .landing-moment--open { padding-bottom: calc(clamp(2rem, 8vh, 4.5rem) + 3.5rem); }
        }
        @media (max-width: 720px) {
          .landing-moment--intro { justify-content: flex-start; }
          /* Here the two eyebrow phrases wrap onto two lines; a dash between them would
             dangle at the end of the first. */
          .landing-eyebrow > .landing-rule { display: none; }
          .landing-eyebrow { gap: 0.45rem 0.85rem; }
          .landing-copy-inner::before { inset: -22% -18%; }
          .landing-cue { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .landing-cue-line::after { animation: none; }
        }
      `}</style>
    </section>
  )
}
