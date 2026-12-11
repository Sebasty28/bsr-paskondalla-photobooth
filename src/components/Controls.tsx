import {
  Camera,
  Check,
  Download,
  ImagePlus,
  LoaderCircle,
  RotateCcw,
  Share2,
  Sparkles,
  Square,
  SwitchCamera,
  Timer,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { SLOT_COUNT } from '../config'
import { filterDef } from '../lib/filters'
import { MAX_ZOOM } from '../lib/image'
import type { Booth } from '../hooks/useBooth'
import type { CardMode } from '../hooks/useStripLayout'

/*
 * The buttons sit in their own card under (or beside) the photostrip: two rows joined edge
 * to edge (no gaps), the same height in every state so the strip never jumps.
 * Stacked (phones) they must add up to PANEL_HEIGHT in useStripLayout.
 */
const ROWS: Record<CardMode, { one: string; two: string }> = {
  stacked: { one: 'h-12 text-[15px]', two: 'h-11 text-sm' },
  side: { one: 'h-14 text-lg', two: 'h-12 text-base' },
}
const ICON = 'size-5 shrink-0'

type ButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary'
  icon?: ReactNode
}

/** Flat, edge-to-edge button: the button card's rounded corners shape the outer ones. */
function PanelButton({ variant = 'primary', icon, className = '', children, ...rest }: ButtonProps) {
  const look =
    variant === 'primary'
      ? 'bg-booth-ink text-white active:bg-[#34343d]'
      : 'bg-booth-lilac text-booth-ink active:bg-[#e2dcee]'
  return (
    <button
      type="button"
      className={`flex min-w-0 items-center justify-center gap-2 px-3 font-semibold transition-colors duration-100 select-none disabled:opacity-60 ${look} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  )
}

/** Full label when the card is wide enough (≥ 240px), a short one otherwise. */
function Label({ long, short = long }: { long: string; short?: string }) {
  if (short === long) return <span className="truncate">{long}</span>
  return (
    <>
      <span className="truncate @min-[15rem]:hidden">{short}</span>
      <span className="hidden truncate @min-[15rem]:inline">{long}</span>
    </>
  )
}

const spinner = <LoaderCircle className={`${ICON} animate-spin`} />

/** Three dots + "2 of 3" so people always know how far along the strip is. */
function Progress({ booth }: { booth: Booth }) {
  const { photos, filled, phase, shot } = booth
  const text = phase === 'shooting' && shot ? `Photo ${shot.index} of ${shot.total}` : `${filled} of ${SLOT_COUNT}`
  return (
    <span className="inline-flex shrink-0 items-center gap-2 rounded-full border-2 border-booth-ink bg-white px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap">
      <span className="flex gap-1" aria-hidden>
        {photos.map((p, i) => (
          <span key={i} className={`size-2 rounded-full ${p ? 'bg-booth-red' : 'border border-booth-ink/40'}`} />
        ))}
      </span>
      {text}
    </span>
  )
}

/** "Start over" asks for a second tap so a stray touch can't wipe the strip. */
function StartOver({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(t)
  }, [armed])

  return (
    <button
      type="button"
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-booth-ink px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap transition-colors ${
        armed ? 'bg-booth-ink text-white' : 'bg-white text-booth-ink active:bg-booth-lilac'
      }`}
      onClick={() => {
        if (!armed) return setArmed(true)
        setArmed(false)
        onConfirm()
      }}
    >
      <RotateCcw className="size-3.5" />
      {armed ? 'Tap to clear' : 'Start over'}
    </button>
  )
}

/**
 * Progress + Start over. Kept at the LEFT: hosts such as Netlify float a
 * "Powered by" badge over the bottom-right corner of the screen.
 */
export function StatusBar({ booth }: { booth: Booth }) {
  const canStartOver = booth.phase === 'idle' && booth.filled > 0 && booth.editSlot === null
  return (
    <div aria-label="Booth status" className="flex h-8 items-center gap-2">
      {canStartOver && <StartOver onConfirm={booth.startOver} />}
      <Progress booth={booth} />
    </div>
  )
}

function hintFor(booth: Booth) {
  if (booth.editSlot !== null) return 'Pinch or use the slider to zoom, and drag to move. Tap Done when it looks right.'
  if (booth.phase === 'ready') return '3…2…1 for each photo. Tap Start when you’re ready.'
  if (booth.phase === 'shooting') return 'Look at the camera and smile!'
  if (booth.complete) return 'Download it or share it to your story. Retake any photo you don’t like.'
  return 'Three photos, one strip. Photos stay on this device.'
}

export function ControlPanel({
  booth,
  mode,
  onOpenFilters,
}: {
  booth: Booth
  mode: CardMode
  /** Opens the filter sheet (reindeer, red nose…). */
  onOpenFilters: () => void
}) {
  const { phase, complete, filled, camera, strip, count, shot, photos, review, editSlot, planned } = booth
  const live = camera.status === 'live'
  const rows = ROWS[mode]
  const editing = editSlot !== null ? photos[editSlot] : null

  let row1: ReactNode
  let row2: ReactNode

  if (phase === 'idle' && editSlot !== null && editing?.crop) {
    // Close-up editor for a gallery photo: zoom row + Reset / Replace / Done.
    const zoom = editing.crop.zoom
    const step = (factor: number) => booth.setZoom(editSlot, Math.min(MAX_ZOOM, Math.max(1, zoom * factor)))
    row1 = (
      <div className={`${rows.one} flex shrink-0 items-center gap-1 bg-booth-ink px-1 text-white`}>
        <button type="button" aria-label="Zoom out" className="grid size-10 shrink-0 place-items-center rounded-full active:bg-white/15 disabled:opacity-40" disabled={zoom <= 1} onClick={() => step(1 / 1.25)}>
          <ZoomOut className={ICON} />
        </button>
        <input
          type="range"
          aria-label="Zoom"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          onChange={(e) => booth.setZoom(editSlot, Number(e.target.value))}
          className="h-8 min-w-0 flex-1 cursor-pointer accent-white"
        />
        <button type="button" aria-label="Zoom in" className="grid size-10 shrink-0 place-items-center rounded-full active:bg-white/15 disabled:opacity-40" disabled={zoom >= MAX_ZOOM} onClick={() => step(1.25)}>
          <ZoomIn className={ICON} />
        </button>
      </div>
    )
    row2 = (
      <div className={`${rows.two} flex shrink-0 divide-x divide-booth-ink/15`}>
        <PanelButton variant="secondary" className="flex-1" aria-label="Reset" icon={<RotateCcw className="size-4 shrink-0" />} onClick={() => booth.resetCrop(editSlot)}>
          <span className="hidden truncate @min-[15rem]:inline">Reset</span>
        </PanelButton>
        <PanelButton variant="secondary" className="flex-1" aria-label="Replace photo" icon={<ImagePlus className="size-4 shrink-0" />} onClick={() => booth.choosePhoto(editSlot)}>
          <span className="hidden truncate @min-[15rem]:inline">Replace</span>
        </PanelButton>
        <PanelButton variant="secondary" className="flex-1 font-bold" icon={<Check className={ICON} />} onClick={booth.finishEdit}>
          <span className="truncate">Done</span>
        </PanelButton>
      </div>
    )
  } else if (phase === 'shooting') {
    const label = !live
      ? 'Starting camera…'
      : review
        ? 'Nice shot!'
        : count !== null
          ? `Look at the camera… ${count}`
          : shot && shot.index > 1
            ? 'Next one…'
            : 'Get ready…'
    row1 = (
      <div role="status" className={`${rows.one} flex shrink-0 items-center justify-center gap-2 bg-booth-ink px-3 font-semibold text-white`}>
        {live ? <Timer className={ICON} /> : spinner}
        <span className="truncate tabular-nums">{label}</span>
      </div>
    )
    row2 = (
      <PanelButton variant="secondary" className={`${rows.two} w-full shrink-0`} icon={<Square className="size-4 shrink-0" />} onClick={booth.cancel}>
        Stop
      </PanelButton>
    )
  } else if (phase === 'ready') {
    row1 = (
      <PanelButton className={`${rows.one} w-full shrink-0`} icon={live ? <Camera className={ICON} /> : spinner} disabled={!live} onClick={booth.startShooting}>
        {live ? (
          <Label long={planned === 1 ? 'Start' : `Start · ${planned} photos`} short="Start" />
        ) : (
          <Label long="Starting camera…" short="Starting…" />
        )}
      </PanelButton>
    )
    const current = filterDef(booth.filter)
    const filterIcon = booth.filterLoading ? (
      spinner
    ) : current.id === 'none' ? (
      <Sparkles className={ICON} />
    ) : (
      <span className="text-lg leading-none" aria-hidden>
        {current.icon}
      </span>
    )
    // Narrow cards show icons only; the labels appear once there's room.
    row2 = (
      <div className={`${rows.two} flex shrink-0 divide-x divide-booth-ink/15`}>
        <PanelButton variant="secondary" className="flex-1" aria-label="Cancel" icon={<X className={ICON} />} onClick={booth.cancel}>
          <span className="hidden truncate @min-[17rem]:inline">Cancel</span>
        </PanelButton>
        <PanelButton
          variant="secondary"
          className="flex-[1.4]"
          aria-label={current.id === 'none' ? 'Filters' : `Filter: ${current.label}`}
          icon={filterIcon}
          onClick={onOpenFilters}
        >
          <span className="truncate">Filters</span>
        </PanelButton>
        {camera.canFlip && (
          <PanelButton
            variant="secondary"
            className="flex-1"
            aria-label="Flip camera"
            icon={<SwitchCamera className={ICON} />}
            disabled={!live}
            onClick={() => void booth.flipCamera()}
          >
            <span className="hidden truncate @min-[17rem]:inline">Flip</span>
          </PanelButton>
        )}
      </div>
    )
  } else if (complete) {
    row1 = (
      <div className={`${rows.one} flex shrink-0 divide-x divide-white/20`}>
        <PanelButton className="flex-1" icon={strip ? <Download className={ICON} /> : spinner} disabled={!strip} onClick={booth.download}>
          {!strip ? (
            <Label long="Preparing…" />
          ) : strip.canShare ? (
            <Label long="Download" short="Save" />
          ) : (
            <Label long="Download photo" short="Download" />
          )}
        </PanelButton>
        {strip?.canShare && (
          <PanelButton className="flex-1" icon={<Share2 className={ICON} />} onClick={() => void booth.share()}>
            Share
          </PanelButton>
        )}
      </div>
    )
    row2 = (
      <div className={`${rows.two} flex shrink-0 divide-x divide-booth-ink/15 bg-booth-lilac`} role="group" aria-label="Retake a photo">
        <button
          type="button"
          className="flex shrink-0 items-center gap-1.5 px-3 font-semibold text-booth-ink transition-colors duration-100 active:bg-booth-ink active:text-white"
          onClick={booth.retakeAll}
        >
          <RotateCcw className="size-4 shrink-0" />
          <Label long="Retake all" short="All" />
        </button>
        {photos.map((_, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Retake photo ${i + 1}`}
            className="min-w-0 flex-1 font-bold text-booth-ink transition-colors duration-100 active:bg-booth-ink active:text-white"
            onClick={() => void booth.retake(i)}
          >
            {i + 1}
          </button>
        ))}
      </div>
    )
  } else {
    row1 = (
      <PanelButton className={`${rows.one} w-full shrink-0`} icon={<Camera className={ICON} />} onClick={() => void booth.openCamera()}>
        <Label long={filled === 0 ? 'Open camera' : 'Continue with camera'} short={filled === 0 ? 'Open camera' : 'Continue'} />
      </PanelButton>
    )
    row2 = (
      <PanelButton variant="secondary" className={`${rows.two} w-full shrink-0`} icon={<ImagePlus className={ICON} />} onClick={() => booth.choosePhoto()}>
        <Label long="Choose from gallery" short="Gallery" />
      </PanelButton>
    )
  }

  return (
    <div className="@container flex min-w-0 flex-1 flex-col">
      {mode === 'side' && (
        <div className="flex flex-1 flex-col gap-3 p-5">
          <h2 className="text-xl leading-tight font-bold text-booth-ink">Paskondalla Photobooth</h2>
          <p className="text-[15px] leading-snug text-booth-ink/70">{hintFor(booth)}</p>
          <div className="mt-auto">
            <StatusBar booth={booth} />
          </div>
        </div>
      )}
      {row1}
      {row2}
    </div>
  )
}
