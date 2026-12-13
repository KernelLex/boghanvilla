// Draws a pre-rendered image sequence (see scripts/extract-frames.sh) to a canvas — the
// engine behind the home page's scroll-scrubbed landing video.
//
// Smoothness: the playhead is fractional, and between two frames the canvas shows a
// blend of both, weighted by the fraction. So the picture changes continuously as you
// scroll instead of stepping from one still to the next. The playhead eases toward
// where the scroll says it should be, and once scrolling stops it settles onto the
// nearest key frame (see keyEvery), so a resting picture is always one crisp,
// full-quality frame, never a blend.
//
// Memory: a decoded 1920x1080 frame is ~8 MB, so all ~340 decoded at once would be over
// 2.5 GB (iOS Safari kills tabs far below that). So frames are held two ways:
//   - every frame as its compressed Blob (~75 KB), fetched once in the background,
//     nearest-the-playhead first;
//   - only a window of frames decoded, as ImageBitmaps — decoded off the main thread,
//     and freed explicitly with close() once the picture moves on. The window spans
//     what the picture is about to show: from where it is to where the scroll has put
//     the playhead (it trails the scroll slightly), plus a margin in the direction of
//     travel.
// Drawing is then a cheap blit of already-decoded frames. If the frames either side of
// the playhead aren't decoded yet (a fast scroll), the nearest decoded ones on each side
// are blended instead, and key frames are fetched and decoded before the in-betweens —
// so a scroll that outruns the decoder loses temporal detail, not continuity.

export interface FrameSequenceOptions {
  canvas: HTMLCanvasElement
  frameCount: number
  /** Pixel size of every frame (they're all the same). */
  frameWidth: number
  frameHeight: number
  frameUrl: (index: number) => string
  /** Every keyEvery-th frame, and the last, is a key frame: encoded at full quality,
   *  the only frames the picture comes to rest on, and the first to be loaded. The
   *  frames between are lighter and only seen mid-scroll, blended. Default 1 (all). */
  keyEvery?: number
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

// Decode margins beyond the picture's path, ahead and behind in the direction of travel,
// and a cap on the whole window for a fast scroll, when the picture trails the scroll
// furthest (24 frames: ~200 MB of bitmaps at 1920x1080, ~65 MB for the phone set).
const DECODE_AHEAD = 10
const DECODE_BEHIND = 4
const MAX_DECODED = 24
const MAX_PARALLEL_DECODES = 4
const MAX_PARALLEL_FETCHES = 6
// The decode window, and this many frames past it in the direction of travel, are
// fetched before the rest of the background queue.
const FETCH_BEYOND_WINDOW = 10
// Two decoded frames further apart than this aren't blended: the double image would
// show. The nearer one is shown on its own until the frames between arrive.
const MAX_BLEND_SPAN = 4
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

/** Indices in [lo, hi], nearest `from` first: `from`, then alternately one step back
 *  against `toward` and one step on along it, widening. */
function* nearestFirst(from: number, toward: number, lo: number, hi: number) {
  const reach = Math.max(hi - from, from - lo) + 1
  for (let offset = 0; offset <= reach; offset++) {
    const on = from + offset * toward
    const back = from - (offset + 1) * toward
    if (on >= lo && on <= hi) yield on
    if (back >= lo && back <= hi) yield back
  }
}

/** Background load order: key frames before in-betweens, each coarse to fine (every
 *  32nd first, then every 16th, …) — so the whole scroll range is scrubbable early, at
 *  low temporal resolution, and fills in. */
function loadOrder(count: number, isKey: (index: number) => boolean): number[] {
  const order: number[] = []
  const queued = new Uint8Array(count)
  const add = (i: number) => {
    if (!queued[i]) { queued[i] = 1; order.push(i) }
  }
  add(0)
  add(count - 1)
  const keys: number[] = []
  const between: number[] = []
  for (let i = 0; i < count; i++) (isKey(i) ? keys : between).push(i)
  for (const group of [keys, between]) {
    for (let stride = 32; stride >= 1; stride >>= 1) {
      for (let k = 0; k < group.length; k += stride) add(group[k])
    }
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
  const keyEvery = Math.max(1, Math.floor(options.keyEvery ?? 1))
  const isKey = (index: number) => index % keyEvery === 0 || index === last
  const ctx = canvas.getContext('2d', { alpha: false })

  const blobs: (Blob | undefined)[] = new Array(frameCount)
  const requested = new Uint8Array(frameCount)
  const decoded = new Map<number, Decoded>()
  const decoding = new Set<number>()
  const onCanvas = new Set<number>() // frames in the current picture: never evicted
  const abort = new AbortController()
  const queue = loadOrder(frameCount, isKey)
  let queueCursor = 0

  let destroyed = false
  let everDecoded = false
  let ready = false
  let target = 0       // where the scroll puts the playhead (fractional frames)
  let displayed = 0    // where the picture is: eases toward target, settles on a key frame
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
    // The nearest decoded frame at or before the playhead, and at or after it. Usually
    // the two whole frames either side; mid fast-scroll, whatever has been decoded.
    let below = -1
    let above = -1
    for (const index of decoded.keys()) {
      if (index <= displayed && index > below) below = index
      if (index >= displayed && (above === -1 || index < above)) above = index
    }
    if (below === -1 && above === -1) return
    if (below === -1) return paint(above)
    if (above === -1 || above === below) return paint(below)
    const span = above - below
    const fraction = (displayed - below) / span
    if (span > MAX_BLEND_SPAN) return paint(fraction <= 0.5 ? below : above)
    const weight = Math.round(fraction * BLEND_STEPS)
    if (weight === 0) return paint(below)
    if (weight === BLEND_STEPS) return paint(above)
    paint(below, above, weight)
  }

  // ── Playhead easing ──────────────────────────────────────────────────────────────

  /** The key frame nearest `position`: where the picture comes to rest. */
  function restingFrame(position: number): number {
    const before = Math.floor(position / keyEvery) * keyEvery
    const after = Math.min(before + keyEvery, last) // the last frame is always a key
    return position - before <= after - position ? before : after
  }

  function tick(now: number) {
    rafId = 0
    if (destroyed) return
    const dt = lastTick ? Math.min(64, now - lastTick) : 16
    lastTick = now
    const resting = now - lastSeekAt > REST_AFTER_MS
    const goal = resting ? restingFrame(target) : target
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

  /** Which way the picture is moving: toward the playhead, or once it's there, the way
   *  the scroll last went. */
  function heading(): number {
    return target > displayed ? 1 : target < displayed ? -1 : direction
  }

  /** The frame the picture is on, rounded back against its heading: the first frame it
   *  still needs. */
  function pictureFrame(): number {
    return heading() > 0 ? Math.floor(displayed) : Math.ceil(displayed)
  }

  /** The frames worth having decoded: everything between the picture and the playhead —
   *  the picture trails the scroll, and passes through all of them — plus margins. */
  function windowBounds(): [number, number] {
    let lo = Math.floor(Math.min(displayed, target)) - (direction > 0 ? DECODE_BEHIND : DECODE_AHEAD)
    let hi = Math.floor(Math.max(displayed, target)) + 1 + (direction > 0 ? DECODE_AHEAD : DECODE_BEHIND)
    // A fast scroll can leave the picture far behind: keep the end it reaches first.
    if (hi - lo + 1 > MAX_DECODED) {
      if (heading() > 0) hi = lo + MAX_DECODED - 1
      else lo = hi - MAX_DECODED + 1
    }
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
    // Key frames in the window first, then the in-betweens; each nearest the picture
    // first, on its way toward the playhead.
    const from = pictureFrame()
    const toward = heading()
    decodes: for (const keysOnly of [true, false]) {
      for (const index of nearestFirst(from, toward, lo, hi)) {
        if (decoding.size >= MAX_PARALLEL_DECODES) break decodes
        if (keysOnly && !isKey(index)) continue
        if (decoded.has(index) || decoding.has(index) || !blobs[index]) continue
        startDecode(index)
      }
    }
    // Nothing decoded anywhere near the picture yet: decode the nearest loaded frame, so
    // there's always something to show while the background fetch catches up.
    if (decoded.size === 0 && decoding.size === 0) {
      let nearest = -1
      for (let d = 0; d < frameCount && nearest === -1; d++) {
        if (blobs[from + d]) nearest = from + d
        else if (blobs[from - d]) nearest = from - d
      }
      if (nearest !== -1) startDecode(nearest)
    }
  }

  // ── Fetching ─────────────────────────────────────────────────────────────────────

  /** The next frame to fetch: anything missing in the decode window, or just beyond it
   *  in the direction of travel, first (key frames, then the in-betweens, each nearest
   *  the picture first); then the coarse-to-fine background queue. */
  function nextToFetch(): number {
    const [lo, hi] = windowBounds()
    const nearLo = direction > 0 ? lo : Math.max(0, lo - FETCH_BEYOND_WINDOW)
    const nearHi = direction > 0 ? Math.min(last, hi + FETCH_BEYOND_WINDOW) : hi
    const from = pictureFrame()
    const toward = heading()
    for (const keysOnly of [true, false]) {
      for (const index of nearestFirst(from, toward, nearLo, nearHi)) {
        if (!requested[index] && (!keysOnly || isKey(index))) return index
      }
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
