import { FRAME, OUTPUT, type Slot } from '../config'

/** Scale from frame units to output pixels. */
const OUTPUT_SCALE = OUTPUT.width / FRAME.width

/** Pixel size a photo is stored at, so it drops into its window 1:1 in the final JPEG. */
export function slotPixelSize(slot: Slot) {
  return {
    width: Math.round(slot.w * OUTPUT_SCALE),
    height: Math.round(slot.h * OUTPUT_SCALE),
  }
}

type Drawable = HTMLVideoElement | HTMLImageElement

/**
 * How a gallery photo sits in its window.
 * x / y: 0–1 per axis, which part shows (same meaning as CSS object-position %).
 * zoom:  1 = the photo just covers the window; up to MAX_ZOOM.
 */
export type Crop = { x: number; y: number; zoom: number }
export const DEFAULT_CROP: Crop = { x: 0.5, y: 0.5, zoom: 1 }
export const MAX_ZOOM = 3

/** Gallery photos are kept at most this many pixels (enough to zoom in, light on phone memory). */
const GALLERY_MAX_PIXELS = 4_000_000

/** A photo placed in a slot: the image, plus how it is framed if it can be adjusted. */
export type PlacedPhoto = { url: string; crop: Crop | null }

/** Part of a sw×sh image that fills a w×h box, like CSS `object-fit: cover` + `object-position`, zoomed. */
export function coverCrop(sw: number, sh: number, w: number, h: number, crop: Crop = DEFAULT_CROP) {
  const scale = Math.max(w / sw, h / sh) * crop.zoom
  const cw = w / scale
  const ch = h / scale
  return { sx: (sw - cw) * crop.x, sy: (sh - ch) * crop.y, sw: cw, sh: ch }
}

function sourceSize(src: Drawable) {
  return src instanceof HTMLVideoElement
    ? { w: src.videoWidth, h: src.videoHeight }
    : { w: src.naturalWidth, h: src.naturalHeight }
}

/**
 * Draws `src` into a slot-sized canvas, centre-cropped like CSS `object-fit: cover`
 * (the same crop the live preview shows), optionally mirrored like a selfie preview.
 * `decorate` then paints on top of the finished picture (e.g. a camera filter).
 */
export function cropToSlot(
  src: Drawable,
  slot: Slot,
  mirror = false,
  decorate?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
): Promise<Blob> {
  const { width, height } = slotPixelSize(slot)
  const { w: sw, h: sh } = sourceSize(src)
  if (!sw || !sh) return Promise.reject(new Error('Image has no size yet'))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('Canvas is not supported'))

  const crop = coverCrop(sw, sh, width, height)
  if (mirror) {
    ctx.translate(width, 0)
    ctx.scale(-1, 1)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  decorate?.(ctx, width, height)
  return canvasToJpeg(canvas)
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality = OUTPUT.quality): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not create the image'))),
      'image/jpeg',
      quality,
    )
  })
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Could not load image: ${url}`))
    img.src = url
  })
}

let framePromise: Promise<HTMLImageElement> | null = null
/** The frame artwork, loaded once and reused for every composite. */
export function loadFrame() {
  framePromise ??= loadImage(FRAME.src).catch((err) => {
    framePromise = null
    throw err
  })
  return framePromise
}

/**
 * Turns a picked gallery file into a JPEG of the whole picture (not cropped yet),
 * so it can be moved and zoomed in its window. It is kept large enough to zoom in
 * sharply but shrunk from 12 MP originals so phones don't run out of memory.
 */
export async function fileToGalleryPhoto(file: File, slot: Slot): Promise<{ blob: Blob; aspect: number }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    const { width: w, height: h } = slotPixelSize(slot)
    const iw = img.naturalWidth
    const ih = img.naturalHeight
    if (!iw || !ih) throw new Error('Image has no size')
    const cover = Math.max(w / iw, h / ih)
    const scale = Math.min(1, Math.max(cover, Math.min(cover * MAX_ZOOM, Math.sqrt(GALLERY_MAX_PIXELS / (iw * ih)))))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(iw * scale))
    canvas.height = Math.max(1, Math.round(ih * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not supported')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { blob: await canvasToJpeg(canvas), aspect: iw / ih }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Builds the final photostrip: background → photos in their windows → frame on top
 * (so decorations that overlap the windows sit over the photos, as in the design).
 */
export async function composeStrip(placed: PlacedPhoto[]): Promise<Blob> {
  const width = OUTPUT.width
  const height = Math.round(FRAME.height * OUTPUT_SCALE)
  const [frame, ...photos] = await Promise.all([loadFrame(), ...placed.map((p) => loadImage(p.url))])

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not supported')
  ctx.imageSmoothingQuality = 'high'

  ctx.fillStyle = FRAME.background
  ctx.fillRect(0, 0, width, height)

  FRAME.slots.forEach((slot, i) => {
    const photo = photos[i]
    if (!photo) return
    const dw = Math.round(slot.w * OUTPUT_SCALE)
    const dh = Math.round(slot.h * OUTPUT_SCALE)
    const crop = coverCrop(photo.naturalWidth, photo.naturalHeight, dw, dh, placed[i].crop ?? DEFAULT_CROP)
    ctx.drawImage(
      photo,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      Math.round(slot.x * OUTPUT_SCALE),
      Math.round(slot.y * OUTPUT_SCALE),
      dw,
      dh,
    )
  })

  ctx.drawImage(frame, 0, 0, width, height)
  return canvasToJpeg(canvas)
}
