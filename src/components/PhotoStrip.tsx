import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { FRAME, type Slot } from '../config'
import type { CameraStatus } from '../hooks/useCamera'
import type { Photo } from '../hooks/useBooth'
import { debugSlots } from '../lib/device'
import { detectFaces, smoothFaces } from '../lib/faceTracker'
import { drawFilter, filterDef, stepSnow, type FilterId, type FilterRuntime } from '../lib/filters'
import { MAX_ZOOM, type Crop } from '../lib/image'

type Props = {
  width: number
  height: number
  photos: (Photo | null)[]
  videoRef: RefObject<HTMLVideoElement | null>
  activeSlot: number | null
  cameraStatus: CameraStatus
  mirrored: boolean
  count: number | null
  flash: { slot: number; key: number } | null
  /** Just took a photo: show it instead of the live camera. */
  review: boolean
  /** Finished JPEG; shown in place of the live layers so it can be long-pressed to save. */
  finalUrl: string | null
  /** Gallery photo open in the close-up editor: every gesture on the strip adjusts it. */
  editSlot: number | null
  /** Set when gallery photos may be moved / zoomed (camera idle). */
  onReframe?: (slot: number, crop: Crop) => void
  /** Quick tap on a gallery photo: open it in the close-up editor. */
  onEdit?: (slot: number) => void
  /** Camera filter shown over the live view (and baked into each shot by the booth). */
  filter: FilterId
  filterRuntime: RefObject<FilterRuntime>
}

/**
 * Draws the camera filter over the live view, finding faces ~25 times a second.
 * It writes the faces it finds into `runtime`, which the booth reads at each shot.
 */
function FilterOverlay({
  videoRef,
  runtime,
  mirrored,
  style,
}: {
  videoRef: RefObject<HTMLVideoElement | null>
  runtime: RefObject<FilterRuntime>
  mirrored: boolean
  style: CSSProperties
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mirroredRef = useRef(mirrored)
  mirroredRef.current = mirrored

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    let lastDetect = 0
    let lostAt = 0
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      const canvas = canvasRef.current
      const video = videoRef.current
      const rt = runtime.current
      if (!canvas || !video || !rt) return
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now

      if (rt.id === 'snow') stepSnow(rt.snow, dt)
      if (filterDef(rt.id).usesFace && video.readyState >= 2 && now - lastDetect > 40) {
        lastDetect = now
        try {
          const found = detectFaces(video)
          if (found.length) {
            rt.faces = smoothFaces(rt.faces, found)
            lostAt = 0
          } else if (rt.faces.length) {
            // Keep stickers through a missed frame or two; drop them once the face is really gone.
            lostAt ||= now
            if (now - lostAt > 300) rt.faces = []
          }
        } catch (err) {
          console.error(err)
        }
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(canvas.clientWidth * dpr)
      const h = Math.round(canvas.clientHeight * dpr)
      if (!w || !h) return
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, w, h)
      drawFilter(ctx, rt, { width: video.videoWidth, height: video.videoHeight }, w, h, mirroredRef.current)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [videoRef, runtime])

  return <canvas ref={canvasRef} className="pointer-events-none absolute" style={style} aria-hidden />
}

/** Places an element exactly over a photo window, in % of the frame. */
function slotBox(slot: Slot): CSSProperties {
  return {
    left: `${(slot.x / FRAME.width) * 100}%`,
    top: `${(slot.y / FRAME.height) * 100}%`,
    width: `${(slot.w / FRAME.width) * 100}%`,
    height: `${(slot.h / FRAME.height) * 100}%`,
  }
}

/** Size of a photo at zoom 1 (just covering its window), as a multiple of the window's width / height. */
function coverSize(photoAspect: number, slot: Slot) {
  const s = slot.w / slot.h
  return photoAspect > s ? { w: photoAspect / s, h: 1 } : { w: 1, h: s / photoAspect }
}

/** Lays a gallery photo out inside its window according to its crop (all in %, so it scales with the strip). */
function cropStyle(photoAspect: number, slot: Slot, crop: Crop): CSSProperties {
  const base = coverSize(photoAspect, slot)
  const w = base.w * crop.zoom * 100
  const h = base.h * crop.zoom * 100
  return {
    position: 'absolute',
    maxWidth: 'none',
    width: `${w}%`,
    height: `${h}%`,
    left: `${-(w - 100) * crop.x}%`,
    top: `${-(h - 100) * crop.y}%`,
  }
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const TAP_MS = 400 // longer presses are left alone (iOS long-press → Save to Photos)

type Point = { x: number; y: number }

type Gesture = {
  slot: number
  pointers: Map<number, Point & { x0: number; y0: number }>
  /** The window on screen and the photo's size in it at zoom 1 (screen px). */
  box: DOMRect
  baseW: number
  baseH: number
  crop: Crop
  /** Re-anchored whenever a finger is added or lifted. */
  anchor: { crop: Crop; u: number; v: number; spread: number }
  moved: boolean
  startedAt: number
  mouse: boolean
}

const centroid = (pts: Point[]) => ({
  x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
  y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
})
const spreadOf = (pts: Point[]) => (pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0)

/**
 * Where the photo's point (u, v) — fractions of the photo — must sit so it stays
 * under screen point `at` at `zoom`: the maths behind drag, pinch and wheel.
 */
function cropKeeping(g: Gesture, u: number, v: number, at: Point, zoom: number): Crop {
  const rw = g.baseW * zoom
  const rh = g.baseH * zoom
  const left = at.x - g.box.left - u * rw
  const top = at.y - g.box.top - v * rh
  const ox = rw - g.box.width
  const oy = rh - g.box.height
  return {
    zoom,
    x: ox > 0.5 ? clamp(-left / ox, 0, 1) : 0.5,
    y: oy > 0.5 ? clamp(-top / oy, 0, 1) : 0.5,
  }
}

/** Which fraction of the photo is under screen point `at` right now. */
function photoPointAt(g: Gesture, at: Point) {
  const rw = g.baseW * g.crop.zoom
  const rh = g.baseH * g.crop.zoom
  const left = -(rw - g.box.width) * g.crop.x
  const top = -(rh - g.box.height) * g.crop.y
  return { u: (at.x - g.box.left - left) / rw, v: (at.y - g.box.top - top) / rh }
}

export function PhotoStrip({
  width,
  height,
  photos,
  videoRef,
  activeSlot,
  cameraStatus,
  mirrored,
  count,
  flash,
  review,
  finalUrl,
  editSlot,
  onReframe,
  onEdit,
  filter,
  filterRuntime,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<Gesture | null>(null)
  /** Starts listening on the window for the rest of a gesture (set up in the effect below). */
  const attachRef = useRef<() => void>(() => {})
  const [preview, setPreview] = useState<{ slot: number; crop: Crop } | null>(null)
  // Latest props for the native (non-React) listeners below.
  const latest = useRef({ photos, editSlot, onReframe, onEdit })
  latest.current = { photos, editSlot, onReframe, onEdit }

  const slotPx = (width * FRAME.slots[0].w) / FRAME.width
  const videoSlot = FRAME.slots[activeSlot ?? 0]
  const showVideo = activeSlot !== null && cameraStatus === 'live' && !review

  // ── Move / zoom gallery photos ────────────────────────────────────────────
  /** The adjustable photo a gesture at this point is for (the open one in the editor). */
  const targetAt = (clientX: number, clientY: number) => {
    const { photos, editSlot } = latest.current
    if (editSlot !== null) return photos[editSlot]?.crop ? editSlot : -1
    const r = rootRef.current!.getBoundingClientRect()
    const fx = ((clientX - r.left) / r.width) * FRAME.width
    const fy = ((clientY - r.top) / r.height) * FRAME.height
    const i = FRAME.slots.findIndex((s) => fx >= s.x && fx <= s.x + s.w && fy >= s.y && fy <= s.y + s.h)
    return i >= 0 && photos[i]?.crop ? i : -1
  }

  const startGesture = (slot: number) => {
    const photo = latest.current.photos[slot]!
    const box = rootRef.current!.querySelector(`[data-slot="${slot}"]`)!.getBoundingClientRect()
    const base = coverSize(photo.aspect, FRAME.slots[slot])
    const g: Gesture = {
      slot,
      pointers: new Map(),
      box,
      baseW: base.w * box.width,
      baseH: base.h * box.height,
      crop: photo.crop!,
      anchor: { crop: photo.crop!, u: 0.5, v: 0.5, spread: 0 },
      moved: false,
      startedAt: performance.now(),
      mouse: false,
    }
    return g
  }

  const reanchor = (g: Gesture) => {
    const pts = [...g.pointers.values()]
    if (!pts.length) return
    const { u, v } = photoPointAt(g, centroid(pts))
    g.anchor = { crop: g.crop, u, v, spread: spreadOf(pts) }
  }

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const g = gestureRef.current
      const p = g?.pointers.get(e.pointerId)
      if (!g || !p) return
      p.x = e.clientX
      p.y = e.clientY
      const pts = [...g.pointers.values()]
      if (!g.moved && pts.length < 2 && Math.hypot(p.x - p.x0, p.y - p.y0) < 4) return
      g.moved = true
      const spread = spreadOf(pts)
      const zoom =
        pts.length > 1 && g.anchor.spread > 0
          ? clamp((g.anchor.crop.zoom * spread) / g.anchor.spread, 1, MAX_ZOOM)
          : g.anchor.crop.zoom
      g.crop = cropKeeping(g, g.anchor.u, g.anchor.v, centroid(pts), zoom)
      setPreview({ slot: g.slot, crop: g.crop })
    }

    const onDown = (e: PointerEvent) => {
      // A second finger joining a gesture (it may land outside the strip).
      const g = gestureRef.current
      if (!g || g.pointers.has(e.pointerId) || g.pointers.size >= 2 || g.mouse) return
      g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY })
      g.moved = true
      reanchor(g)
    }

    const onUp = (e: PointerEvent) => {
      const g = gestureRef.current
      if (!g || !g.pointers.delete(e.pointerId)) return
      if (g.pointers.size) return reanchor(g)
      gestureRef.current = null
      detach()
      const { onReframe, onEdit, editSlot } = latest.current
      if (g.moved) onReframe?.(g.slot, g.crop)
      else if (editSlot === null && e.type === 'pointerup' && performance.now() - g.startedAt < TAP_MS) onEdit?.(g.slot)
      setPreview(null)
    }

    const attach = () => {
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerdown', onDown)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
    }
    const detach = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    attachRef.current = attach

    // Mouse wheel / trackpad pinch (ctrl+wheel) zooms around the cursor.
    const root = rootRef.current!
    let wheel: { g: Gesture; timer?: ReturnType<typeof setTimeout> } | null = null
    const onWheel = (e: WheelEvent) => {
      if (!latest.current.onReframe || gestureRef.current) return
      const slot = targetAt(e.clientX, e.clientY)
      if (slot < 0) return
      e.preventDefault()
      if (!wheel || wheel.g.slot !== slot) {
        if (wheel) clearTimeout(wheel.timer)
        wheel = { g: startGesture(slot) }
      }
      const g = wheel.g
      const at = { x: e.clientX, y: e.clientY }
      const { u, v } = photoPointAt(g, at)
      const zoom = clamp(g.crop.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), 1, MAX_ZOOM)
      g.crop = cropKeeping(g, u, v, at, zoom)
      setPreview({ slot, crop: g.crop })
      clearTimeout(wheel.timer)
      wheel.timer = setTimeout(() => {
        latest.current.onReframe?.(g.slot, g.crop)
        setPreview(null)
        wheel = null
      }, 250)
    }
    root.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      detach()
      root.removeEventListener('wheel', onWheel)
      if (wheel) clearTimeout(wheel.timer)
    }
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!onReframe || gestureRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    const slot = targetAt(e.clientX, e.clientY)
    if (slot < 0) return
    const g = startGesture(slot)
    g.mouse = e.pointerType === 'mouse'
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY })
    reanchor(g)
    gestureRef.current = g
    if (g.mouse) e.currentTarget.setPointerCapture(e.pointerId)
    attachRef.current()
  }

  return (
    <div
      ref={rootRef}
      className="no-callout relative overflow-hidden bg-white"
      style={{ width, height, borderRadius: Math.max(4, width * 0.03), touchAction: 'none' }}
      onPointerDown={onPointerDown}
    >
      {FRAME.slots.map((slot, i) => {
        const photo = photos[i]
        const crop = preview?.slot === i ? preview.crop : photo?.crop
        return (
          <div
            key={i}
            data-slot={i}
            className={`absolute flex items-center justify-center overflow-hidden ${
              crop && onReframe ? 'cursor-grab active:cursor-grabbing' : ''
            }`}
            style={{ ...slotBox(slot), background: FRAME.background }}
          >
            {photo ? (
              <img
                src={photo.url}
                alt={`Photo ${i + 1}`}
                className={crop ? '' : 'h-full w-full object-cover'}
                style={crop ? cropStyle(photo.aspect, slot, crop) : undefined}
                draggable={false}
              />
            ) : (
              <span className="font-medium text-booth-muted" style={{ fontSize: Math.max(10, slotPx * 0.09) }}>
                Photo {i + 1}
              </span>
            )}
          </div>
        )
      })}

      {/* One video element for the whole session; it moves to whichever slot is active. */}
      <video
        ref={videoRef}
        className="absolute object-cover transition-opacity duration-200"
        style={{
          ...slotBox(videoSlot),
          opacity: showVideo ? 1 : 0,
          transform: mirrored ? 'scaleX(-1)' : undefined,
        }}
        autoPlay
        muted
        playsInline
        disablePictureInPicture
        aria-hidden
      />

      {showVideo && filter !== 'none' && (
        <FilterOverlay videoRef={videoRef} runtime={filterRuntime} mirrored={mirrored} style={slotBox(videoSlot)} />
      )}

      {activeSlot !== null && cameraStatus === 'starting' && (
        <div className="absolute flex items-center justify-center bg-black/5" style={slotBox(FRAME.slots[activeSlot])}>
          <span
            className="animate-spin rounded-full border-booth-ink/20 border-t-booth-ink"
            style={{ width: slotPx * 0.18, height: slotPx * 0.18, borderWidth: Math.max(2, slotPx * 0.02) }}
          />
        </div>
      )}

      <img
        src={FRAME.src}
        alt=""
        className="pointer-events-none absolute inset-0 h-full w-full"
        draggable={false}
      />

      {/* The photo being edited gets a soft outline so it's clear what the fingers move. */}
      {editSlot !== null && (
        <div
          className="pointer-events-none absolute rounded-[2px] shadow-[0_0_0_2px_rgb(255_255_255/0.9),0_0_0_5px_rgb(0_0_0/0.25)]"
          style={slotBox(FRAME.slots[editSlot])}
        />
      )}

      {activeSlot !== null && count !== null && (
        <div
          className="pointer-events-none absolute flex items-center justify-center"
          style={slotBox(FRAME.slots[activeSlot])}
          aria-live="assertive"
        >
          <span
            key={count}
            className="animate-count font-bold text-white tabular-nums"
            style={{ fontSize: slotPx * 0.5, textShadow: '0 2px 12px rgb(0 0 0 / 0.45)' }}
          >
            {count}
          </span>
        </div>
      )}

      {/* Hidden (not removed) while adjusting, so the finger keeps its target and the live layers show through. */}
      {finalUrl && (
        <img
          src={finalUrl}
          alt="Your Paskondalla photostrip"
          className="allow-callout absolute inset-0 h-full w-full"
          style={{ opacity: preview ? 0 : 1 }}
          draggable={false}
        />
      )}

      {flash && (
        <div
          key={flash.key}
          className="animate-flash pointer-events-none absolute bg-white"
          style={slotBox(FRAME.slots[flash.slot])}
        />
      )}

      {debugSlots &&
        FRAME.slots.map((slot, i) => (
          <div
            key={`debug-${i}`}
            className="pointer-events-none absolute flex items-start justify-start border-2 border-dashed border-cyan-400"
            style={slotBox(slot)}
          >
            <span className="bg-cyan-400 px-1 text-[10px] font-bold text-black">{i + 1}</span>
          </div>
        ))}
    </div>
  )
}
