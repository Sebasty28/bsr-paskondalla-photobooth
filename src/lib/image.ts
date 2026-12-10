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

function sourceSize(src: Drawable) {
  return src instanceof HTMLVideoElement
    ? { w: src.videoWidth, h: src.videoHeight }
    : { w: src.naturalWidth, h: src.naturalHeight }
}

/**
 * Draws `src` into a slot-sized canvas, centre-cropped like CSS `object-fit: cover`
 * (the same crop the live preview shows), optionally mirrored like a selfie preview.
 */
export function cropToSlot(src: Drawable, slot: Slot, mirror = false): Promise<Blob> {
  const { width, height } = slotPixelSize(slot)
  const { w: sw, h: sh } = sourceSize(src)
  if (!sw || !sh) return Promise.reject(new Error('Image has no size yet'))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('Canvas is not supported'))

  const scale = Math.max(width / sw, height / sh)
  const cw = width / scale
  const ch = height / scale
  const cx = (sw - cw) / 2
  const cy = (sh - ch) / 2

  if (mirror) {
    ctx.translate(width, 0)
    ctx.scale(-1, 1)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, cx, cy, cw, ch, 0, 0, width, height)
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

/** Turns a picked gallery file into a slot-sized JPEG. */
export async function fileToSlotPhoto(file: File, slot: Slot): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    return await cropToSlot(img, slot)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Builds the final photostrip: background → photos in their windows → frame on top
 * (so decorations that overlap the windows sit over the photos, as in the design).
 */
export async function composeStrip(photoUrls: string[]): Promise<Blob> {
  const width = OUTPUT.width
  const height = Math.round(FRAME.height * OUTPUT_SCALE)
  const [frame, ...photos] = await Promise.all([loadFrame(), ...photoUrls.map(loadImage)])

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
    ctx.drawImage(
      photo,
      Math.round(slot.x * OUTPUT_SCALE),
      Math.round(slot.y * OUTPUT_SCALE),
      Math.round(slot.w * OUTPUT_SCALE),
      Math.round(slot.h * OUTPUT_SCALE),
    )
  })

  ctx.drawImage(frame, 0, 0, width, height)
  return canvasToJpeg(canvas)
}
