/**
 * Christmas camera filters. The same drawing code paints the live preview and
 * the saved photo, so the photo matches what people saw.
 */
import type { TrackedFace } from './faceTracker'
import { coverCrop } from './image'

export type FilterId = 'none' | 'reindeer' | 'nose' | 'santa' | 'stars' | 'tree' | 'snow'

export type FilterDef = { id: FilterId; label: string; icon: string; usesFace: boolean }

export const FILTERS: FilterDef[] = [
  { id: 'none', label: 'None', icon: '🚫', usesFace: false },
  { id: 'reindeer', label: 'Reindeer', icon: '🦌', usesFace: true },
  { id: 'nose', label: 'Red nose', icon: '🔴', usesFace: true },
  { id: 'santa', label: 'Santa hat', icon: '🎅', usesFace: true },
  { id: 'stars', label: 'Star eyes', icon: '🤩', usesFace: true },
  { id: 'tree', label: 'Tree hat', icon: '🎄', usesFace: true },
  { id: 'snow', label: 'Snow', icon: '❄️', usesFace: false },
]

export const filterDef = (id: FilterId) => FILTERS.find((f) => f.id === id)!

/** What the camera run reads at the moment of each shot (kept outside React state). */
export type FilterRuntime = { id: FilterId; faces: TrackedFace[]; snow: Flake[] }

// ── Artwork ─────────────────────────────────────────────────────────────────
const svg = (body: string, viewBox: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`)}`

const ANTLER_PATHS = [
  'M92 136 C84 104 70 80 48 58 C36 46 28 34 24 16',
  'M70 84 C56 80 42 84 28 96',
  'M52 62 C50 46 54 30 64 18',
  'M36 44 C26 40 16 42 6 50',
]
const antler = (color: string, width: number) =>
  `<g fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${ANTLER_PATHS.map((d) => `<path d="${d}"/>`).join('')}</g>`
const ANTLERS_SVG = svg(
  `<g id="a">${antler('#4a2a12', 14)}${antler('#8a5629', 8)}${antler('#b07a45', 3)}</g>` +
    `<use href="#a" transform="matrix(-1 0 0 1 240 0)"/>`,
  '0 0 240 140',
)

const SANTA_HAT_SVG = svg(
  `<path d="M30 150 C44 92 80 40 140 26 C176 18 200 40 196 70 C178 58 156 60 146 74 C164 98 178 124 184 150 Z" fill="#c8102e"/>` +
    `<path d="M140 26 C176 18 200 40 196 70 C186 62 174 60 164 62 C170 46 162 32 140 26 Z" fill="#8f0b21"/>` +
    `<path d="M60 140 C70 100 92 70 120 52" fill="none" stroke="#e23b4f" stroke-width="10" stroke-linecap="round" opacity=".6"/>` +
    `<circle cx="196" cy="74" r="21" fill="#fff"/><circle cx="190" cy="68" r="8" fill="#f1eef7"/>` +
    `<rect x="14" y="138" width="188" height="46" rx="23" fill="#fff"/>` +
    `<rect x="14" y="138" width="188" height="46" rx="23" fill="none" stroke="#dcd6e8" stroke-width="3"/>`,
  '0 0 220 190',
)

const images = new Map<string, HTMLImageElement>()
function art(src: string) {
  let img = images.get(src)
  if (!img) {
    img = new Image()
    img.decoding = 'async'
    img.src = src
    images.set(src, img)
  }
  return img
}

/** Starts loading the artwork so it's ready before the first frame needs it. */
export function preloadFilterArt() {
  return Promise.all([ANTLERS_SVG, SANTA_HAT_SVG].map((s) => art(s).decode().catch(() => {})))
}

const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'

// ── Faces in the picture ────────────────────────────────────────────────────
type P = { x: number; y: number }

/** A face placed in the w×h picture (px), mirrored like the preview, with its size and tilt. */
type PlacedFace = { leftEye: P; rightEye: P; nose: P; between: P; unit: number; roll: number; up: P }

/**
 * Converts faces from camera-frame fractions to the picture: the window shows a
 * centred "cover" crop of the camera frame, mirrored for the selfie camera.
 */
function placeFaces(faces: TrackedFace[], videoW: number, videoH: number, w: number, h: number, mirror: boolean): PlacedFace[] {
  const c = coverCrop(videoW, videoH, w, h)
  const map = (p: P): P => {
    const x = ((p.x * videoW - c.sx) * w) / c.sw
    return { x: mirror ? w - x : x, y: ((p.y * videoH - c.sy) * h) / c.sh }
  }
  return faces.map((f) => {
    const a = map(f.rightEye)
    const b = map(f.leftEye)
    const [left, right] = a.x <= b.x ? [a, b] : [b, a]
    const dx = right.x - left.x
    const dy = right.y - left.y
    const unit = Math.hypot(dx, dy) || 1 // eye-to-eye distance: everything is sized from it
    return {
      leftEye: left,
      rightEye: right,
      nose: map(f.nose),
      between: { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 },
      unit,
      roll: Math.atan2(dy, dx),
      up: { x: dy / unit, y: -dx / unit },
    }
  })
}

const along = (f: PlacedFace, from: P, units: number): P => ({ x: from.x + f.up.x * f.unit * units, y: from.y + f.up.y * f.unit * units })

function posed(ctx: CanvasRenderingContext2D, at: P, roll: number, draw: () => void) {
  ctx.save()
  ctx.translate(at.x, at.y)
  ctx.rotate(roll)
  draw()
  ctx.restore()
}

function drawImageAnchored(ctx: CanvasRenderingContext2D, img: HTMLImageElement, f: PlacedFace, at: P, width: number, ax: number, ay: number) {
  if (!img.complete || !img.naturalWidth) return
  const w = width * f.unit
  const h = (w * img.naturalHeight) / img.naturalWidth
  posed(ctx, at, f.roll, () => ctx.drawImage(img, -w * ax, -h * ay, w, h))
}

function drawNose(ctx: CanvasRenderingContext2D, f: PlacedFace) {
  const r = f.unit * 0.36
  const { x, y } = f.nose
  ctx.save()
  ctx.shadowColor = 'rgba(255, 40, 40, 0.75)'
  ctx.shadowBlur = r * 1.6
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r)
  g.addColorStop(0, '#ff9a9a')
  g.addColorStop(0.35, '#f02424')
  g.addColorStop(1, '#a3000f')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawEmoji(ctx: CanvasRenderingContext2D, emoji: string, at: P, size: number, roll: number) {
  posed(ctx, at, roll, () => {
    ctx.font = `${size}px ${EMOJI_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(emoji, 0, 0)
  })
}

// ── Snow ────────────────────────────────────────────────────────────────────
export type Flake = { x: number; y: number; r: number; speed: number; sway: number; phase: number; alpha: number }

export function createSnow(count = 38): Flake[] {
  return Array.from({ length: count }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 0.006 + Math.random() * 0.016,
    speed: 0.05 + Math.random() * 0.09,
    sway: 0.01 + Math.random() * 0.02,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.55 + Math.random() * 0.4,
  }))
}

/** Moves the snow on by `dt` seconds (positions are fractions of the window). */
export function stepSnow(snow: Flake[], dt: number) {
  for (const f of snow) {
    f.y += f.speed * dt
    f.phase += dt * 1.6
    if (f.y > 1.05) {
      f.y = -0.05
      f.x = Math.random()
    }
  }
}

function drawSnow(ctx: CanvasRenderingContext2D, snow: Flake[], w: number, h: number) {
  ctx.save()
  ctx.shadowColor = 'rgba(255,255,255,0.8)'
  for (const f of snow) {
    const r = f.r * w
    ctx.shadowBlur = r
    ctx.fillStyle = `rgba(255,255,255,${f.alpha})`
    ctx.beginPath()
    ctx.arc((f.x + Math.sin(f.phase) * f.sway) * w, f.y * h, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

// ── Drawing ─────────────────────────────────────────────────────────────────
/**
 * Paints the filter on a w×h picture of the window. `video` is the camera frame
 * size the faces were found in; `mirror` matches the selfie preview.
 */
export function drawFilter(
  ctx: CanvasRenderingContext2D,
  rt: FilterRuntime,
  video: { width: number; height: number },
  w: number,
  h: number,
  mirror: boolean,
) {
  if (rt.id === 'none') return
  if (rt.id === 'snow') return drawSnow(ctx, rt.snow, w, h)
  if (!video.width || !video.height) return

  for (const f of placeFaces(rt.faces, video.width, video.height, w, h, mirror)) {
    switch (rt.id) {
      case 'reindeer':
        drawImageAnchored(ctx, art(ANTLERS_SVG), f, along(f, f.between, 1.3), 3.2, 0.5, 0.97)
        drawNose(ctx, f)
        break
      case 'nose':
        drawNose(ctx, f)
        break
      case 'santa':
        // The white brim sits across the forehead.
        drawImageAnchored(ctx, art(SANTA_HAT_SVG), f, along(f, f.between, 0.95), 3.1, 108 / 220, 162 / 190)
        break
      case 'stars':
        drawEmoji(ctx, '⭐', f.leftEye, f.unit * 1.05, f.roll)
        drawEmoji(ctx, '⭐', f.rightEye, f.unit * 1.05, f.roll)
        break
      case 'tree':
        drawEmoji(ctx, '🎄', along(f, f.between, 2.1), f.unit * 2.2, f.roll)
        break
    }
  }
}
