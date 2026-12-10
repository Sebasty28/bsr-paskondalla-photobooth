import type { CSSProperties, RefObject } from 'react'
import { FRAME, type Slot } from '../config'
import type { CameraStatus } from '../hooks/useCamera'
import type { Photo } from '../hooks/useBooth'
import { debugSlots } from '../lib/device'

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
  /** Finished JPEG; shown in place of the live layers so it can be long-pressed to save. */
  finalUrl: string | null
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
  finalUrl,
}: Props) {
  const slotPx = (width * FRAME.slots[0].w) / FRAME.width
  const videoSlot = FRAME.slots[activeSlot ?? 0]
  const showVideo = activeSlot !== null && cameraStatus === 'live'

  return (
    <div
      className="no-callout relative overflow-hidden bg-white"
      style={{ width, height, borderRadius: Math.max(4, width * 0.035) }}
    >
      {FRAME.slots.map((slot, i) => (
        <div
          key={i}
          className="absolute flex items-center justify-center overflow-hidden"
          style={{ ...slotBox(slot), background: FRAME.background }}
        >
          {photos[i] ? (
            <img src={photos[i].url} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" draggable={false} />
          ) : (
            <span className="font-medium text-booth-muted" style={{ fontSize: Math.max(10, slotPx * 0.09) }}>
              Photo {i + 1}
            </span>
          )}
        </div>
      ))}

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

      {finalUrl && (
        <img
          src={finalUrl}
          alt="Your Paskondalla photostrip"
          className="allow-callout absolute inset-0 h-full w-full"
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
