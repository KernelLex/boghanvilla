// Draws the landing's 3D scene: the drone footage rebuilt as geometry, seen from anywhere
// along the drone's own flight path.
//
// Each key frame of the footage is a relief: a fine grid, every point of it pushed out
// along its line of sight to the real depth of what it shows, with the frame itself as the
// texture. Moving the virtual camera then moves the mandap, pool and trees past each other
// as they really do. To draw any point of the flight, the key frames either side of it are
// both seen from the camera's exact position there and merged pixel by pixel: where the
// camera's move has opened a gap behind an edge in one, the other, which saw behind that
// edge, fills it. On a key frame itself the result is that frame, untouched.

export interface SceneData {
  /** The camera's lens: focal length in frame pixels, radial distortion k1 and k2. */
  lens: number[]
  /** Camera orientation (unit quaternion x, y, z, w; world -> camera) and position, one per frame. */
  path: number[][]
  /** Pixel spacing of the depth grid's points. */
  step: number
  /** By key frame: where its depth image starts and ends in the depth file, and the inverse
   *  depths that image's black and white stand for. */
  depth: Record<string, number[]>
}

export interface Layer {
  index: number
  picture: WebGLTexture
  depth: WebGLTexture
}

export interface SceneRenderer {
  upload(index: number, picture: TexImageSource, depth: TexImageSource): Layer
  release(layer: Layer): void
  /** Show the flight at `position` (fractional frame), from one key frame or two. */
  draw(position: number, a: Layer, b?: Layer): void
  destroy(): void
}

// Full size of the footage. The portrait set is a centre crop of it.
const FULL_W = 1920
const FULL_H = 1080
// While the camera moves, the picture is put together at no more than this many pixels
// (2560x1440) and scaled up: past that a moving picture shows no more detail, and weak
// laptop graphics would struggle to fill a 4K screen. At rest it's drawn at full size.
const MAX_MOVING_PIXELS = 2560 * 1440

const RELIEF_VERTEX = `#version 300 es
precision highp float;
uniform highp sampler2D depth;
uniform mat3 turn;   // key frame's camera -> current camera
uniform vec3 shift;
uniform vec2 span;
uniform vec3 lens;
uniform ivec4 grid;  // columns, rows, first column, pixel spacing
uniform vec2 crop;   // left edge and width of the picture within the full frame
uniform vec2 cover;  // frame pixels from the centre -> clip space
out vec2 at;         // position in the picture, pixels
const vec2 FULL = vec2(${FULL_W}., ${FULL_H}.);
void main() {
  // The grid has one extra ring of points around the picture, which smears its edge outwards:
  // something to show where neither key frame reaches.
  ivec2 point = ivec2(gl_VertexID % (grid.x + 2), gl_VertexID / (grid.x + 2)) - 1;
  ivec2 cell = clamp(point, ivec2(0), grid.xy - 1);
  vec2 beyond = vec2(point - cell) * FULL;
  cell.x += grid.z;
  vec2 px = vec2(cell * grid.w);
  // Through the lens, out along the line of sight...
  vec2 seen = (px - FULL * .5 - .5) / lens.x, ray = seen;
  for (int i = 0; i < 4; i++) {
    float r = dot(ray, ray);
    ray = seen / (1. + r * (lens.y + r * lens.z));
  }
  float near = mix(span.x, span.y, texelFetch(depth, cell, 0).r); // 1 / distance
  vec3 p = turn * vec3(ray, 1.) + near * shift;
  // ...and back in through the current camera's.
  vec2 q = p.xy / p.z;
  float r = dot(q, q);
  q *= lens.x * (1. + r * (lens.y + r * lens.z));
  gl_Position = vec4((q + .5 + beyond) * cover, 1. - 1.4 * near / p.z / span.y, 1.);
  at = px - vec2(crop.x, 0.);
}`

// Cubic lookup in five bilinear taps: keeps the footage's fine detail, which plain bilinear
// filtering would soften whenever the camera is between two key frames. CRISP is a little
// past the usual -.5 (Catmull-Rom), to make up for what merging two pictures smooths away.
const RELIEF_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform vec2 crop;
uniform float zoom; // picture pixels per screen pixel
in vec2 at;
out vec4 color;
const float CRISP = -.75;
vec3 cubic(vec2 p, vec2 size) {
  vec2 c = floor(p - .5) + .5, f = p - c;
  vec2 w0 = CRISP * f * (1. - f) * (1. - f);
  vec2 w1 = 1. + f * f * ((CRISP + 2.) * f - CRISP - 3.);
  vec2 w3 = CRISP * f * f * (1. - f);
  vec2 w2 = 1. - w0 - w1 - w3;
  vec2 w12 = w1 + w2;
  vec2 t0 = (c - 1.) / size, t12 = (c + w2 / w12) / size, t3 = (c + 2.) / size;
  vec4 sum = vec4(texture(picture, t12).rgb, 1.) * (w12.x * w12.y)
    + vec4(texture(picture, vec2(t12.x, t0.y)).rgb, 1.) * (w12.x * w0.y)
    + vec4(texture(picture, vec2(t0.x, t12.y)).rgb, 1.) * (w0.x * w12.y)
    + vec4(texture(picture, vec2(t3.x, t12.y)).rgb, 1.) * (w3.x * w12.y)
    + vec4(texture(picture, vec2(t12.x, t3.y)).rgb, 1.) * (w12.x * w3.y);
  return clamp(sum.rgb / sum.a, 0., 1.);
}
void main() {
  vec2 size = vec2(crop.y, ${FULL_H}.);
  // How tightly the picture still sits here: 1 as shot, towards 0 where the relief has been
  // stretched across a gap the camera's move has opened.
  vec2 a = dFdx(at), b = dFdy(at);
  float tight = abs(a.x * b.y - a.y * b.x) / (max(length(a), length(b)) * zoom + 1e-5);
  vec2 rim = min(at, size - at);
  float trust = smoothstep(.4, .85, tight) * smoothstep(0., 32., min(rim.x, rim.y));
  color = vec4(cubic(at, size), max(trust, .004)); // never quite 0: that means nothing was drawn here
}`

const MERGE_VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4. - 1., 0., 1.); }`

const MERGE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D first, second;
uniform vec2 canvas;
uniform float mixing; // how far the camera is from the first key frame to the second
out vec4 color;
void main() {
  vec2 p = gl_FragCoord.xy / canvas;
  vec4 a = texture(first, p), b = texture(second, p);
  // The nearer key frame carries the picture, handing over around half-way. The other always
  // keeps a small say, which is all it takes to fill the gaps the nearer one doesn't trust.
  float share = mix(.03, .97, smoothstep(.25, .75, mixing));
  float wa = a.a * (1. - share), wb = b.a * share;
  color = vec4((a.rgb * wa + b.rgb * wb) / max(wa + wb, 1e-6), 1.);
}`

type Vec3 = [number, number, number]

/** Rotation matrix (row major) of a quaternion that needn't be normalised. */
function rotation([x, y, z, w]: number[]): number[] {
  const s = 2 / (x * x + y * y + z * z + w * w)
  return [
    1 - s * (y * y + z * z), s * (x * y - z * w), s * (x * z + y * w),
    s * (x * y + z * w), 1 - s * (x * x + z * z), s * (y * z - x * w),
    s * (x * z - y * w), s * (y * z + x * w), 1 - s * (x * x + y * y),
  ]
}

function createProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const made = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(made, shader)
    gl.deleteShader(shader) // freed along with the program
  }
  gl.linkProgram(made)
  const linked = gl.getProgramParameter(made, gl.LINK_STATUS) as boolean
  if (!linked) console.error('Landing scene shader:', gl.getProgramInfoLog(made))
  const found = new Map<string, WebGLUniformLocation | null>()
  return {
    made,
    linked,
    at(name: string) {
      if (!found.has(name)) found.set(name, gl.getUniformLocation(made, name))
      return found.get(name)!
    },
  }
}

/** Null if this browser can't draw the scene: no WebGL 2, or only in software, far too slowly. */
export function createSceneRenderer(
  canvas: HTMLCanvasElement, scene: SceneData, frameWidth: number,
): SceneRenderer | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, failIfMajorPerformanceCaveat: true })
  if (!gl || gl.isContextLost()) return null
  const relief = createProgram(gl, RELIEF_VERTEX, RELIEF_FRAGMENT)
  const merge = createProgram(gl, MERGE_VERTEX, MERGE_FRAGMENT)
  if (!relief.linked || !merge.linked) return null

  // The grid, as one triangle strip per row of cells.
  const cropX = (FULL_W - frameWidth) / 2
  const columns = frameWidth / scene.step + 1
  const rows = FULL_H / scene.step + 1
  const across = columns + 2 // with the extra ring
  const strip = new Uint32Array((rows + 1) * (across * 2 + 1))
  let n = 0
  for (let y = 0; y < rows + 1; y++) {
    for (let x = 0; x < across; x++) { strip[n++] = y * across + x; strip[n++] = (y + 1) * across + x }
    strip[n++] = 0xffffffff // ends the strip
  }
  const grid = gl.createVertexArray()
  const gridBuffer = gl.createBuffer()
  gl.bindVertexArray(grid)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gridBuffer)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, strip, gl.STATIC_DRAW)

  function texture(filter: number) {
    const made = gl!.createTexture()!
    gl!.bindTexture(gl!.TEXTURE_2D, made)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, filter)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, filter)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE)
    return made
  }

  // One off-screen picture per layer, merged into the canvas.
  const targets = [0, 1].map(() => ({ frame: gl.createFramebuffer(), color: texture(gl.LINEAR), depth: gl.createRenderbuffer() }))
  let targetW = 0
  let targetH = 0
  function sizeTargets() {
    const scale = Math.min(1, Math.sqrt(MAX_MOVING_PIXELS / (canvas.width * canvas.height)))
    const w = Math.round(canvas.width * scale)
    const h = Math.round(canvas.height * scale)
    if (targetW === w && targetH === h) return
    targetW = w
    targetH = h
    for (const target of targets) {
      gl!.bindTexture(gl!.TEXTURE_2D, target.color)
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, targetW, targetH, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null)
      gl!.bindRenderbuffer(gl!.RENDERBUFFER, target.depth)
      gl!.renderbufferStorage(gl!.RENDERBUFFER, gl!.DEPTH_COMPONENT16, targetW, targetH)
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, target.frame)
      gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, target.color, 0)
      gl!.framebufferRenderbuffer(gl!.FRAMEBUFFER, gl!.DEPTH_ATTACHMENT, gl!.RENDERBUFFER, target.depth)
    }
  }

  const path = scene.path
  function cameraAt(position: number): { turn: number[]; place: Vec3 } {
    const i = Math.min(path.length - 2, Math.floor(position))
    const f = position - i
    const a = path[i]
    const b = path[i + 1]
    const side = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -f : f
    const mixed = a.map((v, k) => v * (1 - f) + b[k] * (k < 4 ? side : f))
    return { turn: rotation(mixed), place: [mixed[4], mixed[5], mixed[6]] }
  }

  function drawRelief(layer: Layer, camera: { turn: number[]; place: Vec3 }, target: WebGLFramebuffer | null, w: number, h: number) {
    const key = cameraAt(layer.index)
    const R = camera.turn
    const K = key.turn
    const d = key.place.map((v, i) => v - camera.place[i])
    // current * transpose(key), written column by column for GL
    const turn: number[] = []
    for (let col = 0; col < 3; col++) {
      for (let row = 0; row < 3; row++) {
        turn.push(R[row * 3] * K[col * 3] + R[row * 3 + 1] * K[col * 3 + 1] + R[row * 3 + 2] * K[col * 3 + 2])
      }
    }
    const shift = [0, 1, 2].map((row) => R[row * 3] * d[0] + R[row * 3 + 1] * d[1] + R[row * 3 + 2] * d[2])

    // object-fit: cover, centred: the same crop the CSS poster underneath uses.
    const zoom = Math.min(frameWidth / w, FULL_H / h)
    gl!.uniform1f(relief.at('zoom'), zoom)
    gl!.uniform2f(relief.at('cover'), 2 / (w * zoom), -2 / (h * zoom))
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, target)
    gl!.viewport(0, 0, w, h)
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT)
    gl!.activeTexture(gl!.TEXTURE0)
    gl!.bindTexture(gl!.TEXTURE_2D, layer.depth)
    gl!.activeTexture(gl!.TEXTURE1)
    gl!.bindTexture(gl!.TEXTURE_2D, layer.picture)
    gl!.uniformMatrix3fv(relief.at('turn'), false, turn)
    gl!.uniform3fv(relief.at('shift'), shift)
    gl!.uniform2fv(relief.at('span'), scene.depth[layer.index].slice(2))
    gl!.drawElements(gl!.TRIANGLE_STRIP, strip.length, gl!.UNSIGNED_INT, 0)
  }

  gl.clearColor(0, 0, 0, 0)
  gl.useProgram(relief.made)
  gl.uniform1i(relief.at('depth'), 0)
  gl.uniform1i(relief.at('picture'), 1)
  gl.uniform3fv(relief.at('lens'), scene.lens)
  gl.uniform4i(relief.at('grid'), columns, rows, cropX / scene.step, scene.step)
  gl.uniform2f(relief.at('crop'), cropX, frameWidth)
  gl.useProgram(merge.made)
  gl.uniform1i(merge.at('first'), 0)
  gl.uniform1i(merge.at('second'), 1)

  return {
    upload(index, picture, depth) {
      const layer = { index, picture: texture(gl.LINEAR), depth: texture(gl.NEAREST) }
      gl.bindTexture(gl.TEXTURE_2D, layer.picture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, picture)
      gl.bindTexture(gl.TEXTURE_2D, layer.depth)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, depth)
      return layer
    },
    release(layer) {
      gl.deleteTexture(layer.picture)
      gl.deleteTexture(layer.depth)
    },
    draw(position, a, b) {
      const camera = cameraAt(position)
      gl.bindVertexArray(grid)
      gl.enable(gl.DEPTH_TEST)
      gl.useProgram(relief.made)
      if (!b) { drawRelief(a, camera, null, canvas.width, canvas.height); return }
      sizeTargets()
      drawRelief(a, camera, targets[0].frame, targetW, targetH)
      drawRelief(b, camera, targets[1].frame, targetW, targetH)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.disable(gl.DEPTH_TEST)
      gl.useProgram(merge.made)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, targets[0].color)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, targets[1].color)
      gl.uniform2f(merge.at('canvas'), canvas.width, canvas.height)
      gl.uniform1f(merge.at('mixing'), (position - a.index) / (b.index - a.index))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    // Frees what was made here but leaves the canvas's WebGL context alive: the same canvas
    // is drawn to again when the frame set changes (a phone turned on its side).
    destroy() {
      for (const target of targets) {
        gl.deleteFramebuffer(target.frame)
        gl.deleteTexture(target.color)
        gl.deleteRenderbuffer(target.depth)
      }
      gl.deleteVertexArray(grid)
      gl.deleteBuffer(gridBuffer)
      gl.deleteProgram(relief.made)
      gl.deleteProgram(merge.made)
    },
  }
}
