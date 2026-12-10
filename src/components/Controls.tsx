import {
  Camera,
  Download,
  ImagePlus,
  LoaderCircle,
  RotateCcw,
  Share2,
  Square,
  SwitchCamera,
  Timer,
  X,
} from 'lucide-react'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { SLOT_COUNT } from '../config'
import type { Booth } from '../hooks/useBooth'

/*
 * The panel has the same height in every state (row 1, row 2, status row),
 * so the strip above it never resizes while you use the booth.
 */
const ROW1 = 'h-12 tab:h-14 text-base tab:text-lg'
const ROW2 = 'h-11 tab:h-12 text-[15px] tab:text-base'
const ICON = 'size-5 shrink-0'

type ButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary'
  icon?: ReactNode
}

/** Chunky "blocky" button: ink outline with a hard shadow that presses down on tap. */
function Button({ variant = 'primary', icon, className = '', children, ...rest }: ButtonProps) {
  const look =
    variant === 'primary' ? 'bg-booth-ink text-white' : 'bg-booth-lilac text-booth-ink'
  return (
    <button
      type="button"
      className={`inline-flex min-w-0 items-center justify-center gap-2 rounded-2xl border-2 border-booth-ink px-4 font-semibold shadow-[0_3px_0_var(--color-booth-ink)] transition-[transform,box-shadow,opacity] duration-100 active:translate-y-[3px] active:shadow-none disabled:opacity-60 disabled:active:translate-y-0 disabled:active:shadow-[0_3px_0_var(--color-booth-ink)] ${look} ${className}`}
      {...rest}
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  )
}

const spinner = <LoaderCircle className={`${ICON} animate-spin`} />

/** Three dots + "2 of 3" so people always know how far along the strip is. */
function Progress({ photos }: { photos: Booth['photos'] }) {
  const filled = photos.filter(Boolean).length
  return (
    <span className="inline-flex items-center gap-2 rounded-full border-2 border-booth-ink bg-white px-2.5 py-0.5 text-[13px] font-semibold tab:text-sm">
      <span className="flex gap-1" aria-hidden>
        {photos.map((p, i) => (
          <span
            key={i}
            className={`size-2 rounded-full ${p ? 'bg-booth-red' : 'border border-booth-ink/40'}`}
          />
        ))}
      </span>
      {filled} of {SLOT_COUNT}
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
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-booth-ink px-2.5 py-0.5 text-[13px] font-semibold transition-colors tab:text-sm ${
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

export function Controls({ booth }: { booth: Booth }) {
  const { phase, complete, filled, camera, strip, shot, count, photos, review } = booth
  const live = camera.status === 'live'
  const remaining = SLOT_COUNT - filled

  let row1: ReactNode
  let row2: ReactNode
  /** Plain text on the right of the bottom row (never a button — see below). */
  let hint: ReactNode = 'Photos stay on this device'
  let canStartOver = false

  if (phase === 'shooting') {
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
      <div
        role="status"
        className={`${ROW1} flex items-center justify-center gap-2 rounded-2xl border-2 border-booth-ink bg-booth-ink px-4 font-semibold text-white`}
      >
        {live ? <Timer className={ICON} /> : spinner}
        <span className="truncate tabular-nums">{label}</span>
      </div>
    )
    row2 = (
      <Button variant="secondary" className={`${ROW2} w-full`} icon={<Square className="size-4 shrink-0" />} onClick={booth.cancel}>
        Stop
      </Button>
    )
    hint = shot ? `Photo ${shot.index} of ${shot.total}` : null
  } else if (phase === 'ready') {
    row1 = (
      <Button
        className={`${ROW1} w-full`}
        icon={live ? <Camera className={ICON} /> : spinner}
        disabled={!live}
        onClick={booth.startShooting}
      >
        {!live ? 'Starting camera…' : remaining === 1 ? 'Start' : `Start · ${remaining} photos`}
      </Button>
    )
    row2 = (
      <div className="flex gap-2.5">
        <Button variant="secondary" className={`${ROW2} flex-1`} icon={<X className={ICON} />} onClick={booth.cancel}>
          Cancel
        </Button>
        {camera.canFlip && (
          <Button
            variant="secondary"
            className={`${ROW2} flex-1`}
            icon={<SwitchCamera className={ICON} />}
            disabled={!live}
            onClick={() => void booth.flipCamera()}
          >
            Flip
          </Button>
        )}
      </div>
    )
    hint = '3…2…1 for each photo'
  } else if (complete) {
    row1 = (
      <div className="flex gap-2.5">
        <Button
          className={`${ROW1} flex-1`}
          icon={strip ? <Download className={ICON} /> : spinner}
          disabled={!strip}
          onClick={booth.download}
        >
          {!strip ? 'Preparing…' : strip.canShare ? 'Download' : 'Download photo'}
        </Button>
        {strip?.canShare && (
          <Button
            variant="secondary"
            className={`${ROW1} flex-1`}
            icon={<Share2 className={ICON} />}
            onClick={() => void booth.share()}
          >
            Share
          </Button>
        )}
      </div>
    )
    row2 = (
      <div
        className={`${ROW2} flex items-stretch gap-1.5 rounded-2xl border-2 border-booth-ink bg-white p-1`}
        role="group"
        aria-label="Retake a photo"
      >
        <span className="flex items-center gap-1.5 pr-1 pl-2 font-semibold">
          <RotateCcw className="size-4 shrink-0" />
          Retake
        </span>
        {photos.map((_, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Retake photo ${i + 1}`}
            className="flex-1 rounded-xl bg-booth-lilac font-bold transition-transform duration-100 active:scale-95 active:bg-booth-ink active:text-white"
            onClick={() => void booth.retake(i)}
          >
            {i + 1}
          </button>
        ))}
      </div>
    )
    hint = null
    canStartOver = true
  } else {
    row1 = (
      <Button className={`${ROW1} w-full`} icon={<Camera className={ICON} />} onClick={() => void booth.openCamera()}>
        {filled === 0 ? 'Open camera' : 'Continue with camera'}
      </Button>
    )
    row2 = (
      <Button
        variant="secondary"
        className={`${ROW2} w-full`}
        icon={<ImagePlus className={ICON} />}
        onClick={() => booth.choosePhoto()}
      >
        Choose from gallery
      </Button>
    )
    if (filled > 0) {
      hint = null
      canStartOver = true
    }
  }

  return (
    <div className="flex flex-col gap-2.5 tab:gap-3">
      {row1}
      {row2}
      {/*
        Buttons stay at the LEFT of this row: hosts such as Netlify float a
        "Powered by" badge over the bottom-right corner of the screen.
      */}
      <div className="flex h-8 items-center gap-2 text-[13px] tab:text-sm">
        {canStartOver && <StartOver onConfirm={booth.startOver} />}
        <Progress photos={photos} />
        {hint && <span className="ml-auto min-w-0 truncate text-right text-booth-ink/70">{hint}</span>}
      </div>
    </div>
  )
}
