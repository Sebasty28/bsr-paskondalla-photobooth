import { useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import { FRAME, type Slot } from '../config'
import type { CameraStatus } from '../hooks/useCamera'
import type { Photo } from '../hooks/useBooth'
import { debugSlots } from '../lib/device'
import type { Pos } from '../lib/image'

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
  /** Set when gallery photos may be dragged to re-frame them (camera idle). */
  onReframe?: (slot: number, pos: Pos) => void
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

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

type DragState = {
  pointerId: number
  slot: number
  startX: number
  startY: number
  startPos: Pos
  /** How far the picture overflows the window (px on screen) on each axis. */
  overflowX: number
  overflowY: number
  pos: Pos | null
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
  onReframe,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const [drag, setDrag] = useState<{ slot: number; pos: Pos } | null>(null)

  const slotPx = (width * FRAME.slots[0].w) / FRAME.width
  const videoSlot = FRAME.slots[activeSlot ?? 0]
  const showVideo = activeSlot !== null && cameraStatus === 'live' && !review

  // ── Drag a gallery photo to choose which part fills the window ────────────
  const slotAt = (clientX: number, clientY: number) => {
    const r = rootRef.current!.getBoundingClientRect()
    const fx = ((clientX - r.left) / r.width) * FRAME.width
    const fy = ((clientY - r.top) / r.height) * FRAME.height
    return FRAME.slots.findIndex((s) => fx >= s.x && fx <= s.x + s.w && fy >= s.y && fy <= s.y + s.h)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!onReframe || dragRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    const slot = slotAt(e.clientX, e.clientY)
    const photo = slot >= 0 ? photos[slot] : null
    if (!photo?.pos) return
    const img = rootRef.current!.querySelector<HTMLImageElement>(`[data-slot="${slot}"] img`)
    if (!img?.naturalWidth) return
    const box = img.getBoundingClientRect()
    const scale = Math.max(box.width / img.naturalWidth, box.height / img.naturalHeight)
    const overflowX = img.naturalWidth * scale - box.width
    const overflowY = img.naturalHeight * scale - box.height
    if (overflowX < 1 && overflowY < 1) return // already fits exactly: nothing to move

    dragRef.current = {
      pointerId: e.pointerId,
      slot,
      startX: e.clientX,
      startY: e.clientY,
      startPos: photo.pos,
      overflowX,
      overflowY,
      pos: null,
    }
    // Touch pointers already stick to the element they started on; mice need capturing.
    if (e.pointerType === 'mouse') e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || e.pointerId !== d.pointerId) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.pos && Math.hypot(dx, dy) < 4) return // ignore taps and long-presses
    // Moving the finger right slides the picture right, i.e. shows more of its left side.
    d.pos = {
      x: d.overflowX >= 1 ? clamp01(d.startPos.x - dx / d.overflowX) : d.startPos.x,
      y: d.overflowY >= 1 ? clamp01(d.startPos.y - dy / d.overflowY) : d.startPos.y,
    }
    setDrag({ slot: d.slot, pos: d.pos })
  }

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || e.pointerId !== d.pointerId) return
    dragRef.current = null
    if (d.pos) onReframe?.(d.slot, d.pos)
    setDrag(null)
  }

  return (
    <div
      ref={rootRef}
      className="no-callout relative overflow-hidden bg-white"
      style={{ width, height, borderRadius: Math.max(4, width * 0.035), touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {FRAME.slots.map((slot, i) => {
        const photo = photos[i]
        const pos = drag?.slot === i ? drag.pos : photo?.pos
        return (
          <div
            key={i}
            data-slot={i}
            className={`absolute flex items-center justify-center overflow-hidden ${
              photo?.pos && onReframe ? 'cursor-grab active:cursor-grabbing' : ''
            }`}
            style={{ ...slotBox(slot), background: FRAME.background }}
          >
            {photo ? (
              <img
                src={photo.url}
                alt={`Photo ${i + 1}`}
                className="h-full w-full object-cover"
                style={pos ? { objectPosition: `${pos.x * 100}% ${pos.y * 100}%` } : undefined}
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

      {/* Hidden (not removed) while dragging, so the finger keeps its target and the live layers show through. */}
      {finalUrl && (
        <img
          src={finalUrl}
          alt="Your Paskondalla photostrip"
          className="allow-callout absolute inset-0 h-full w-full"
          style={{ opacity: drag ? 0 : 1 }}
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
