'use client'

import { useEffect, useRef, useState } from 'react'

// Full-screen photo viewer. Any <img data-lightbox="group"> on the page opens
// it on click, and previous/next step through the other images of the same
// group in page order. One delegated listener on the document, so the image
// grids themselves stay plain server-rendered markup.
//
// Built on <dialog>.showModal(): the browser traps focus inside it, makes the
// page behind inert, and closes it on Escape. data-lenis-prevent keeps the
// smooth-scroll library (components/SmoothScroll.tsx) from scrolling the page
// behind on wheel events over it.

interface Photo {
  src: string
  alt: string
}

const SWIPE_PX = 50

export function Lightbox() {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [index, setIndex] = useState(0)
  const touchStartX = useRef<number | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0) return
      const img = (e.target as Element | null)?.closest?.('img[data-lightbox]') as HTMLImageElement | null
      if (!img) return
      const group = img.dataset.lightbox ?? ''
      const members = Array.from(document.querySelectorAll<HTMLImageElement>('img[data-lightbox]'))
        .filter((el) => el.dataset.lightbox === group)
      setPhotos(members.map((el) => ({ src: el.currentSrc || el.src, alt: el.alt })))
      setIndex(Math.max(0, members.indexOf(img)))
      // Lock the page behind: overflow on <html>, restored on close.
      document.documentElement.style.overflow = 'hidden'
      dialog!.showModal()
    }
    function onClose() {
      document.documentElement.style.overflow = ''
    }

    document.addEventListener('click', onClick)
    dialog.addEventListener('close', onClose)
    return () => {
      document.removeEventListener('click', onClick)
      dialog.removeEventListener('close', onClose)
      onClose()
    }
  }, [])

  const count = photos.length
  const step = (by: number) => setIndex((i) => (count ? (i + by + count) % count : 0))

  // Warm the neighbours, so stepping is instant. The grid lazy-loads, so they
  // may not have been fetched yet.
  useEffect(() => {
    if (count < 2) return
    for (const offset of [1, -1]) new Image().src = photos[(index + offset + count) % count].src
  }, [index, count, photos])

  const photo = photos[index]

  return (
    <dialog
      ref={dialogRef}
      className="lightbox"
      aria-label="Photo viewer"
      data-lenis-prevent
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); step(1) }
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
      }}
      // A click on the dark surround (the dialog itself, not its contents) closes it.
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}
      onTouchStart={(e) => { touchStartX.current = e.touches[0]?.clientX ?? null }}
      onTouchEnd={(e) => {
        const start = touchStartX.current
        touchStartX.current = null
        const end = e.changedTouches[0]?.clientX
        if (start == null || end == null || Math.abs(end - start) < SWIPE_PX) return
        step(end < start ? 1 : -1)
      }}
    >
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={photo.src} src={photo.src} alt={photo.alt} className="lightbox-img" />
      )}

      <div className="lightbox-bar">
        <span className="lightbox-caption">{photo?.alt}</span>
        {count > 1 && <span className="lightbox-count">{index + 1} / {count}</span>}
      </div>

      <button type="button" className="lightbox-btn lightbox-close" aria-label="Close" onClick={() => dialogRef.current?.close()}>
        <svg viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      {count > 1 && (
        <>
          <button type="button" className="lightbox-btn lightbox-prev" aria-label="Previous photo" onClick={() => step(-1)}>
            <svg viewBox="0 0 24 24" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <button type="button" className="lightbox-btn lightbox-next" aria-label="Next photo" onClick={() => step(1)}>
            <svg viewBox="0 0 24 24" aria-hidden><path d="M9 5l7 7-7 7" /></svg>
          </button>
        </>
      )}

      <style>{`
        .lightbox {
          width: 100vw; height: 100dvh; max-width: none; max-height: none;
          margin: 0; padding: 0; border: 0; background: transparent;
          overscroll-behavior: contain; touch-action: pan-y pinch-zoom;
        }
        .lightbox[open] { display: flex; align-items: center; justify-content: center; animation: lightbox-in 0.3s var(--ease-arch); }
        .lightbox::backdrop { background: rgba(14, 8, 11, 0.94); }
        .lightbox-img {
          max-width: min(92vw, 1600px); max-height: calc(100dvh - 8.5rem);
          width: auto; height: auto; object-fit: contain; display: block;
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
          animation: lightbox-in 0.35s var(--ease-arch);
        }
        .lightbox-bar {
          position: absolute; left: 0; right: 0; bottom: 0;
          display: flex; justify-content: space-between; align-items: baseline; gap: 1rem;
          padding: 1rem clamp(1rem, 4vw, 2.5rem) calc(1rem + env(safe-area-inset-bottom));
          font-family: var(--font-sans); color: rgba(255, 255, 255, 0.82);
        }
        .lightbox-caption { font-family: var(--font-display); font-style: italic; font-size: 1.05rem; }
        .lightbox-count { font-size: 0.72rem; letter-spacing: 0.16em; white-space: nowrap; }
        .lightbox-btn {
          position: absolute; display: grid; place-items: center;
          width: 3rem; height: 3rem; border-radius: 999px; cursor: pointer;
          background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.28);
          color: #fff; transition: background-color 0.2s ease, border-color 0.2s ease;
        }
        .lightbox-btn:hover { background: rgba(255, 255, 255, 0.18); border-color: rgba(255, 255, 255, 0.6); }
        .lightbox-btn svg { width: 1.25rem; height: 1.25rem; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
        .lightbox-close { top: calc(1rem + env(safe-area-inset-top)); right: clamp(1rem, 3vw, 2rem); }
        .lightbox-prev { left: clamp(0.5rem, 2vw, 1.75rem); top: 50%; transform: translateY(-50%); }
        .lightbox-next { right: clamp(0.5rem, 2vw, 1.75rem); top: 50%; transform: translateY(-50%); }
        @media (max-width: 720px) {
          /* Phones swipe; the arrows move down beside the caption, off the photo. */
          .lightbox-prev, .lightbox-next { top: auto; bottom: calc(3.25rem + env(safe-area-inset-bottom)); transform: none; width: 2.6rem; height: 2.6rem; }
        }
        @keyframes lightbox-in { from { opacity: 0; transform: scale(0.985); } to { opacity: 1; transform: none; } }
      `}</style>
    </dialog>
  )
}
