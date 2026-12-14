// Flies the home page's landing camera through its 3D scene as the page scrolls.
// lib/sceneRenderer.ts draws the scene, from the drone footage's key frames and their depth;
// this file decides where along the flight the camera is, and has the key frames it needs
// there loaded in time.
//
// Smoothness: the camera's position is fractional, and the scene can be seen from every
// point of the flight, so the view glides with the scroll instead of stepping from one
// still to the next. The camera eases toward where the scroll says it should be, and once
// scrolling stops it settles onto the nearest key frame, so a resting picture is always
// the original footage, pixel for pixel.
//
// Memory: a decoded 1920x1080 frame is ~8 MB, so all ~170 key frames at once would be
// ~1.4 GB (iOS Safari kills tabs far below that). So they are held two ways:
//   - every key frame as its compressed Blob (~75 KB), fetched once in the background,
//     nearest the camera first;
//   - only a window of them decoded, as textures on the graphics card: what the camera is
//     about to pass, from where it is to where the scroll has put it (it trails the scroll
//     slightly), plus a margin in the direction of travel.
// If the key frames either side of the camera aren't there yet (a fast scroll), the nearest
// ones that are stand in for them: the picture is rougher for a moment, but keeps moving.

import { createSceneRenderer, type Layer, type SceneData, type SceneRenderer } from './sceneRenderer'

export interface FrameSequenceOptions {
  canvas: HTMLCanvasElement
  /** Length of the flight, in frames of the footage. */
  frameCount: number
  /** Every keyEvery-th frame, and the last, is a key frame: the ones the scene is drawn
   *  from and the only ones loaded. */
  keyEvery: number
  /** Width of the frames in pixels: the full picture, or the portrait crop of it. */
  frameWidth: number
  frameUrl: (index: number) => string
  scene: SceneData
  depthUrl: string
  /** The first picture is on the canvas. */
  onReady?: () => void
  /** This browser can't show the scene (no WebGL 2, or no AVIF support). It has already
   *  shut itself down; the caller should keep its static fallback showing. */
  onUnsupported?: () => void
}

export interface FrameSequence {
  /** Send the camera to `position`, in frames (0 … frameCount - 1, fractional). */
  seek(position: number): void
  destroy(): void
}

interface Decoded {
  source: ImageBitmap | HTMLImageElement
  release(): void
}

// Decode margins beyond the picture's path, ahead and behind in the direction of travel,
// and a cap on the whole window for a fast scroll, when the picture trails the scroll
// furthest (24 frames, so 12 key frames: ~100 MB of textures at 1920x1080, ~32 MB for the
// phone set).
const DECODE_AHEAD = 10
const DECODE_BEHIND = 4
const MAX_DECODED = 24
const MAX_PARALLEL_DECODES = 4
const MAX_PARALLEL_FETCHES = 6
// The decode window, and this many frames past it in the direction of travel, are
// fetched before the rest of the background queue.
const FETCH_BEYOND_WINDOW = 10
// Two key frames further apart than this aren't merged, and one on its own isn't seen from
// further away than this: the gaps behind edges, and past the picture's own, would show.
const MAX_SPAN = 12
const MAX_REACH = 3
// Canvas resolution is capped at 2x CSS pixels: the source frames have no more detail
// than that to give, and a 3x canvas on a phone would only cost memory and fill rate.
const MAX_PIXEL_RATIO = 2
// Camera easing, as time constants (ms): how closely it follows the scroll, how long
// after the last scroll it counts as resting, and how gently it then settles.
const FOLLOW_MS = 70
const REST_AFTER_MS = 150
const SETTLE_MS = 110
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

/** Background load order: coarse to fine (every 32nd key frame first, then every 16th, …),
 *  so the whole flight can be scrolled early, roughly, and fills in. */
function loadOrder(keys: number[]): number[] {
  const order = new Set([keys[0], keys[keys.length - 1]])
  for (let stride = 32; stride >= 1; stride >>= 1) {
    for (let k = 0; k < keys.length; k += stride) order.add(keys[k])
  }
  return [...order]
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
  const { canvas, frameCount, keyEvery, frameWidth, frameUrl, scene, depthUrl, onReady, onUnsupported } = options
  const last = frameCount - 1
  const isKey = (index: number) => index % keyEvery === 0 || index === last
  let renderer: SceneRenderer | null = createSceneRenderer(canvas, scene, frameWidth)

  const blobs: (Blob | undefined)[] = new Array(frameCount)
  let depthFile: Blob | undefined
  const requested = new Uint8Array(frameCount)
  const decoded = new Map<number, Layer>()
  const decoding = new Set<number>()
  const onCanvas = new Set<number>() // key frames in the current picture: never evicted
  const abort = new AbortController()
  const queue = loadOrder(Array.from({ length: frameCount }, (_, i) => i).filter(isKey))
  let queueCursor = 0

  let destroyed = false
  let everDecoded = false
  let ready = false
  let target = 0       // where the scroll puts the camera (fractional frames)
  let displayed = 0    // where the camera is: eases toward target, settles on a key frame
  let direction = 1    // +1 moving forward through the flight, -1 back
  let lastSeekAt = 0
  let rafId = 0
  let lastTick = 0
  let drawnKey = ''    // what's on the canvas, to skip redundant draws

  // ── Drawing ──────────────────────────────────────────────────────────────────────

  /** Show the flight at `position`, from key frame `a`, or `a` and `b` merged. */
  function paint(position: number, a: number, b = a) {
    const key = `${position}:${a}:${b}`
    if (key === drawnKey) return
    drawnKey = key
    renderer!.draw(position, decoded.get(a)!, b === a ? undefined : decoded.get(b)!)
    onCanvas.clear()
    onCanvas.add(a).add(b)
    if (!ready) { ready = true; onReady?.() }
  }

  function render() {
    if (!renderer || destroyed) return
    // The nearest decoded key frame at or before the camera, and at or after it. Usually
    // the two either side; mid fast-scroll, whatever has been decoded.
    let below = -1
    let above = -1
    for (const index of decoded.keys()) {
      if (index <= displayed && index > below) below = index
      if (index >= displayed && (above === -1 || index < above)) above = index
    }
    if (below !== -1 && above !== -1 && above - below <= MAX_SPAN) return paint(displayed, below, above)
    const nearest = below === -1 || (above !== -1 && above - displayed < displayed - below) ? above : below
    if (nearest !== -1) paint(Math.max(nearest - MAX_REACH, Math.min(nearest + MAX_REACH, displayed)), nearest)
  }

  // ── Camera easing ────────────────────────────────────────────────────────────────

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
    pump() // the window moves with the camera, also while it glides on after the last scroll
    render()
    if (displayed !== goal || !resting) wake()
    else lastTick = 0
  }

  function wake() {
    if (!rafId && !destroyed) rafId = requestAnimationFrame(tick)
  }

  // ── Decoding ─────────────────────────────────────────────────────────────────────

  /** Which way the camera is moving: toward its target, or once it's there, the way the
   *  scroll last went. */
  function heading(): number {
    return target > displayed ? 1 : target < displayed ? -1 : direction
  }

  /** The frame the camera is at, rounded back against its heading: the first frame it
   *  still needs. */
  function pictureFrame(): number {
    return heading() > 0 ? Math.floor(displayed) : Math.ceil(displayed)
  }

  /** The frames worth having decoded: everything between the camera and where the scroll
   *  has put it — it trails the scroll, and passes through all of them — plus margins. */
  function windowBounds(): [number, number] {
    let lo = Math.floor(Math.min(displayed, target)) - (direction > 0 ? DECODE_BEHIND : DECODE_AHEAD)
    let hi = Math.floor(Math.max(displayed, target)) + 1 + (direction > 0 ? DECODE_AHEAD : DECODE_BEHIND)
    // A fast scroll can leave the camera far behind: keep the end it reaches first.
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
    const [from, to] = scene.depth[index]
    decoding.add(index)
    Promise.all([decodeBlob(blobs[index]!), decodeBlob(depthFile!.slice(from, to, 'image/avif'))]).then(
      ([picture, depth]) => {
        decoding.delete(index)
        everDecoded = true
        // Keep it if it's in the window, or if it's the only thing there is to show (the
        // stand-in pump() decodes while the fetch hasn't reached the camera yet).
        const [lo, hi] = windowBounds()
        if (!destroyed && renderer && ((index >= lo && index <= hi) || decoded.size === 0)) {
          decoded.set(index, renderer.upload(index, picture.source, depth.source))
          wake()
        }
        picture.release()
        depth.release()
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

  /** Free key frames that have left the window; start decodes for missing ones, nearest
   *  the camera first. */
  function pump() {
    if (destroyed || !renderer || !depthFile) return
    const [lo, hi] = windowBounds()
    for (const [index, layer] of decoded) {
      if ((index < lo || index > hi) && !onCanvas.has(index)) { renderer.release(layer); decoded.delete(index) }
    }
    const from = pictureFrame()
    for (const index of nearestFirst(from, heading(), lo, hi)) {
      if (decoding.size >= MAX_PARALLEL_DECODES) break
      if (blobs[index] && !decoded.has(index) && !decoding.has(index)) startDecode(index)
    }
    // Nothing decoded anywhere near the camera yet: decode the nearest loaded frame, so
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

  /** The next key frame to fetch: anything missing in the decode window, or just beyond it
   *  in the direction of travel, nearest the camera first; then the coarse-to-fine
   *  background queue. */
  function nextToFetch(): number {
    const [lo, hi] = windowBounds()
    const nearLo = direction > 0 ? lo : Math.max(0, lo - FETCH_BEYOND_WINDOW)
    const nearHi = direction > 0 ? Math.min(last, hi + FETCH_BEYOND_WINDOW) : hi
    for (const index of nearestFirst(pictureFrame(), heading(), nearLo, nearHi)) {
      if (isKey(index) && !requested[index]) return index
    }
    while (queueCursor < queue.length && requested[queue[queueCursor]]) queueCursor++
    return queueCursor < queue.length ? queue[queueCursor] : -1
  }

  async function fetchDepth() {
    try {
      const res = await fetch(depthUrl, { signal: abort.signal })
      if (!res.ok) return fail()
      depthFile = await res.blob()
      pump()
    } catch {
      fail()
    }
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
    drawnKey = '' // the resize cleared the canvas: redraw whatever belongs there
    render()
  }

  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  // A phone can take the graphics card away from a page in the background. Start over with
  // it when it's handed back; the fetched frames are still here.
  function onLost(event: Event) {
    event.preventDefault() // asks for it back
    renderer = null
    decoded.clear()
    onCanvas.clear()
  }
  function onRestored() {
    renderer = createSceneRenderer(canvas, scene, frameWidth)
    drawnKey = ''
    pump()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)

  if (!renderer) {
    // No WebGL 2 here: nothing to do but keep the fallback.
    queueMicrotask(fail)
  } else {
    fetchDepth()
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
    canvas.removeEventListener('webglcontextlost', onLost)
    canvas.removeEventListener('webglcontextrestored', onRestored)
    if (rafId) cancelAnimationFrame(rafId)
    for (const layer of decoded.values()) renderer?.release(layer)
    decoded.clear()
    renderer?.destroy()
  }

  return { seek, destroy }
}
