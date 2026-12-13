// Draws a pre-rendered image sequence (see scripts/extract-frames.sh) to a canvas — the
// engine behind the home page's scroll-scrubbed landing video.
//
// Smoothness: the playhead is fractional, and between two frames the canvas shows a
// blend of both, weighted by the fraction. So the picture changes continuously as you
// scroll instead of stepping from one still to the next. The playhead eases toward
// where the scroll says it should be, and once scrolling stops it settles onto the
// nearest whole frame, so a resting picture is always one crisp frame, never a blend.
//
// Memory: a decoded 1920x1080 frame is ~8 MB, so all ~200 decoded at once would be over
// 1.5 GB (iOS Safari kills tabs far below that). So frames are held two ways:
//   - every frame as its compressed Blob (~75 KB), fetched once in the background,
//     nearest-the-playhead first;
//   - only a small window around the playhead decoded, as ImageBitmaps — decoded off
//     the main thread, and freed explicitly with close() once the playhead moves on.
// Drawing is then a cheap blit of already-decoded frames; if the exact frames aren't
// decoded yet (a fast scroll), the nearest decoded one stands in for a moment.

export interface FrameSequenceOptions {
  canvas: HTMLCanvasElement
  frameCount: number
  /** Pixel size of every frame (they're all the same). */
  frameWidth: number
  frameHeight: number
  frameUrl: (index: number) => string
  /** The first frame is on the canvas. */
  onReady?: () => void
  /** This browser can't decode the frames (e.g. no AVIF support). The sequence has
   *  already shut itself down; the caller should keep its static fallback showing. */
  onUnsupported?: () => void
}

export interface FrameSequence {
  /** Move the playhead to `position`, in frames (0 … frameCount - 1, fractional). */
  seek(position: number): void
  destroy(): void
}

interface Decoded {
  source: CanvasImageSource
  release(): void
}

// Frames kept decoded around the playhead, biased in the direction of travel.
const DECODE_AHEAD = 8
const DECODE_BEHIND = 3
const MAX_PARALLEL_DECODES = 4
const MAX_PARALLEL_FETCHES = 6
// Frames just ahead of the playhead are fetched before the rest of the background queue.
const FETCH_NEAR_AHEAD = 12
const FETCH_NEAR_BEHIND = 3
// Canvas resolution is capped at 2x CSS pixels: the source frames have no more detail
// than that to give, and a 3x canvas on a phone would only cost memory and fill rate.
const MAX_PIXEL_RATIO = 2
// Playhead easing, as time constants (ms): how closely it follows the scroll, how long
// after the last scroll it counts as resting, and how gently it then settles.
const FOLLOW_MS = 70
const REST_AFTER_MS = 150
const SETTLE_MS = 110
// Blend weights are quantised to this many steps, so a draw is skipped when nothing
// visible would change.
const BLEND_STEPS = 64

/** Coarse to fine: every 32nd frame first, then every 16th, … then the rest — so the
 *  whole scroll range is scrubbable early, at low temporal resolution, and fills in. */
function loadOrder(count: number): number[] {
  const order: number[] = []
  const queued = new Uint8Array(count)
  const add = (i: number) => {
    if (!queued[i]) { queued[i] = 1; order.push(i) }
  }
  add(0)
  add(count - 1)
  for (let stride = 32; stride >= 1; stride >>= 1) {
    for (let i = 0; i < count; i += stride) add(i)
  }
  return order
}

async function decodeBlob(blob: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      return { source: bitmap, release: () => bitmap.close() }
    } catch {
      // Some engines decode a format in <img> but not in createImageBitmap — try that next.
    }
  }
  const url = URL.createObjectURL(blob)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
  return { source: img, release: () => { URL.revokeObjectURL(url); img.removeAttribute('src') } }
}

export function createFrameSequence(options: FrameSequenceOptions): FrameSequence {
  const { canvas, frameCount, frameWidth, frameHeight, frameUrl, onReady, onUnsupported } = options
  const last = frameCount - 1
  const ctx = canvas.getContext('2d', { alpha: false })

  const blobs: (Blob | undefined)[] = new Array(frameCount)
  const requested = new Uint8Array(frameCount)
  const decoded = new Map<number, Decoded>()
  const decoding = new Set<number>()
  const onCanvas = new Set<number>() // frames in the current picture: never evicted
  const abort = new AbortController()
  const queue = loadOrder(frameCount)
  let queueCursor = 0

  let destroyed = false
  let everDecoded = false
  let ready = false
  let target = 0       // where the scroll puts the playhead (fractional frames)
  let displayed = 0    // where the picture is: eases toward target, settles on a whole frame
  let direction = 1    // +1 moving forward through the video, -1 back
  let lastSeekAt = 0
  let rafId = 0
  let lastTick = 0
  let drawnKey = ''    // what's on the canvas, to skip redundant draws

  // ── Drawing ──────────────────────────────────────────────────────────────────────

  function drawFrame(index: number, alpha: number) {
    const frame = decoded.get(index)!
    const cw = canvas.width
    const ch = canvas.height
    // object-fit: cover, centred — the same crop the CSS poster underneath uses.
    const scale = Math.max(cw / frameWidth, ch / frameHeight)
    const sw = cw / scale
    const sh = ch / scale
    ctx!.globalAlpha = alpha
    ctx!.drawImage(frame.source, (frameWidth - sw) / 2, (frameHeight - sh) / 2, sw, sh, 0, 0, cw, ch)
    ctx!.globalAlpha = 1
  }

  /** Paint frame `a`, with frame `b` blended over it at `weight` (0 … BLEND_STEPS). */
  function paint(a: number, b = -1, weight = 0) {
    const key = b === -1 ? `${a}` : `${a}:${b}:${weight}`
    if (key === drawnKey) return
    drawnKey = key
    drawFrame(a, 1)
    if (b !== -1) drawFrame(b, weight / BLEND_STEPS)
    onCanvas.clear()
    onCanvas.add(a)
    if (b !== -1) onCanvas.add(b)
    if (!ready) { ready = true; onReady?.() }
  }

  function render() {
    if (!ctx || destroyed) return
    const a = Math.floor(displayed)
    const b = Math.min(a + 1, last)
    const weight = Math.round((displayed - a) * BLEND_STEPS)
    const hasA = decoded.has(a)
    const hasB = decoded.has(b)
    if (hasA && (weight === 0 || a === b)) return paint(a)
    if (hasB && weight === BLEND_STEPS) return paint(b)
    if (hasA && hasB) return paint(a, b, weight)
    // The frames for this spot aren't decoded yet: show the nearest one that is.
    const want = Math.round(displayed)
    let best = -1
    let bestDistance = Infinity
    for (const index of decoded.keys()) {
      const distance = Math.abs(index - want)
      if (distance < bestDistance) { bestDistance = distance; best = index }
    }
    if (best !== -1) paint(best)
  }

  // ── Playhead easing ──────────────────────────────────────────────────────────────

  function tick(now: number) {
    rafId = 0
    if (destroyed) return
    const dt = lastTick ? Math.min(64, now - lastTick) : 16
    lastTick = now
    const resting = now - lastSeekAt > REST_AFTER_MS
    const goal = resting ? Math.round(target) : target
    // Exponential ease toward the goal, independent of the display's refresh rate.
    displayed += (goal - displayed) * (1 - Math.exp(-dt / (resting ? SETTLE_MS : FOLLOW_MS)))
    if (Math.abs(goal - displayed) < 0.002) displayed = goal
    render()
    if (displayed !== goal || !resting) rafId = requestAnimationFrame(tick)
    else lastTick = 0
  }

  function wake() {
    if (!rafId && !destroyed) rafId = requestAnimationFrame(tick)
  }

  // ── Decoding ─────────────────────────────────────────────────────────────────────

  function windowBounds(): [number, number] {
    const base = Math.floor(target)
    const lo = base - (direction > 0 ? DECODE_BEHIND : DECODE_AHEAD)
    const hi = base + 1 + (direction > 0 ? DECODE_AHEAD : DECODE_BEHIND)
    return [Math.max(0, lo), Math.min(last, hi)]
  }

  function fail() {
    if (destroyed) return
    destroy()
    onUnsupported?.()
  }

  function startDecode(index: number) {
    const blob = blobs[index]
    if (!blob) return
    decoding.add(index)
    decodeBlob(blob).then(
      (frame) => {
        decoding.delete(index)
        if (destroyed) { frame.release(); return }
        // Keep it if it's in the window, or if it's the only thing there is to show (the
        // stand-in pump() decodes while the fetch hasn't reached the playhead yet).
        const [lo, hi] = windowBounds()
        if ((index < lo || index > hi) && decoded.size > 0) { frame.release(); pump(); return }
        everDecoded = true
        decoded.set(index, frame)
        render()
        pump()
      },
      () => {
        decoding.delete(index)
        // The very first decode failing means the format itself isn't supported here.
        // A later single failure is one bad frame: its neighbours stand in for it.
        if (!everDecoded) fail()
        else pump()
      },
    )
  }

  /** Free frames that have left the window; start decodes for missing ones, nearest
   *  the playhead first. */
  function pump() {
    if (destroyed) return
    const [lo, hi] = windowBounds()
    for (const [index, frame] of decoded) {
      if ((index < lo || index > hi) && !onCanvas.has(index)) { frame.release(); decoded.delete(index) }
    }
    const base = Math.floor(target)
    for (let offset = 0; offset <= DECODE_AHEAD + 1 && decoding.size < MAX_PARALLEL_DECODES; offset++) {
      for (const index of [base + offset * direction, base + (offset + 1) * -direction]) {
        if (decoding.size >= MAX_PARALLEL_DECODES) break
        if (index < lo || index > hi || decoded.has(index) || decoding.has(index) || !blobs[index]) continue
        startDecode(index)
      }
    }
    // Nothing decoded anywhere near the playhead yet: decode the nearest loaded frame, so
    // there's always something to show while the background fetch catches up.
    if (decoded.size === 0 && decoding.size === 0) {
      let nearest = -1
      for (let d = 0; d < frameCount && nearest === -1; d++) {
        if (blobs[base + d]) nearest = base + d
        else if (blobs[base - d]) nearest = base - d
      }
      if (nearest !== -1) startDecode(nearest)
    }
  }

  // ── Fetching ─────────────────────────────────────────────────────────────────────

  /** The next frame to fetch: anything missing just ahead of the playhead first, then
   *  the coarse-to-fine background queue. */
  function nextToFetch(): number {
    const base = Math.floor(target)
    for (let offset = 0; offset <= FETCH_NEAR_AHEAD; offset++) {
      const ahead = base + offset * direction
      if (ahead >= 0 && ahead <= last && !requested[ahead]) return ahead
      const behind = base - offset * direction
      if (offset <= FETCH_NEAR_BEHIND && behind >= 0 && behind <= last && !requested[behind]) return behind
    }
    while (queueCursor < queue.length && requested[queue[queueCursor]]) queueCursor++
    return queueCursor < queue.length ? queue[queueCursor] : -1
  }

  async function fetchWorker() {
    while (!destroyed) {
      const index = nextToFetch()
      if (index === -1) return
      requested[index] = 1
      try {
        const res = await fetch(frameUrl(index), { signal: abort.signal })
        if (!res.ok) {
          // A missing first frame means the sequence isn't deployed: fall back.
          if (index === 0) fail()
          continue
        }
        blobs[index] = await res.blob()
        if (destroyed) return
        const [lo, hi] = windowBounds()
        if ((index >= lo && index <= hi) || decoded.size === 0) pump()
      } catch {
        if (destroyed) return
      }
    }
  }

  // ── Sizing ───────────────────────────────────────────────────────────────────────

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio))
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio))
    if (canvas.width === width && canvas.height === height) return
    canvas.width = width
    canvas.height = height
    // Resizing resets context state, so this goes after it, every time.
    if (ctx) { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high' }
    drawnKey = '' // the resize cleared the canvas: redraw whatever belongs there
    render()
  }

  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  if (!ctx) {
    // No 2D canvas at all — nothing to do here; keep the fallback.
    queueMicrotask(fail)
  } else {
    for (let i = 0; i < MAX_PARALLEL_FETCHES; i++) fetchWorker()
  }

  // ── API ──────────────────────────────────────────────────────────────────────────

  function seek(position: number) {
    if (destroyed) return
    const next = Math.min(last, Math.max(0, position))
    if (next === target) return
    direction = next > target ? 1 : -1
    target = next
    lastSeekAt = performance.now()
    // Before anything is on screen there's nothing to ease from: start where the
    // scroll is (e.g. a reload part-way down the page).
    if (!ready) displayed = target
    pump()
    wake()
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    abort.abort()
    observer.disconnect()
    if (rafId) cancelAnimationFrame(rafId)
    for (const frame of decoded.values()) frame.release()
    decoded.clear()
  }

  return { seek, destroy }
}
