import { useCallback, useEffect, useRef, useState } from 'react'
import { FRAME, OUTPUT, SLOT_COUNT, TIMING } from '../config'
import { canShareFile, inAppBrowser, isIOS } from '../lib/device'
import { CENTER, composeStrip, cropToSlot, fileToGalleryPhoto, type Pos } from '../lib/image'
import { BLOCKING_ERRORS, useCamera, type CameraError } from './useCamera'

/**
 * `pos` is set for gallery photos: they keep the whole picture and can be dragged
 * to choose which part fills the window. Camera shots are already cropped (null).
 */
export type Photo = { url: string; pos: Pos | null }

/**
 * idle     – camera off (empty, partly filled, or finished strip)
 * ready    – camera on in the next empty slot, waiting for "Start"
 * shooting – countdown / capture run in progress (also used for a single retake)
 */
export type Phase = 'idle' | 'ready' | 'shooting'

export type Strip = { url: string; file: File; canShare: boolean }

/** A button on a notice. `slot` = the photo it was for (null = the next empty ones). */
export type NoticeAction = { kind: 'choose-photo' | 'retry'; label: string; slot: number | null }

export type Notice = { tone: 'info' | 'error'; text: string; action?: NoticeAction }

const CAMERA_ERROR_TEXT: Record<CameraError, string> = {
  insecure: 'The camera only works on a secure https:// link.',
  unsupported: "This browser can't open the camera.",
  denied: "Camera access is blocked. Allow it in your browser's site settings, then try again.",
  notfound: 'No camera was found on this device.',
  busy: 'Another app is using the camera. Close it and try again.',
  unknown: "Couldn't start the camera. Please try again.",
}

function cameraNotice(error: CameraError, slot: number | null): Notice {
  let text = CAMERA_ERROR_TEXT[error]
  if (inAppBrowser && (error === 'denied' || error === 'unsupported' || error === 'unknown')) {
    text += ` Opening this page in ${isIOS ? 'Safari' : 'Chrome'} usually fixes it.`
  }
  return {
    tone: 'error',
    text,
    action: BLOCKING_ERRORS.includes(error)
      ? { kind: 'choose-photo', label: 'Choose from gallery', slot }
      : { kind: 'retry', label: 'Try again', slot },
  }
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError'

/** Revoke a little later so an <img> or composite still using the URL can finish loading. */
const revokeLater = (url: string) => setTimeout(() => URL.revokeObjectURL(url), 10_000)

export function useBooth() {
  const camera = useCamera()
  const { start: startCamera, stop: stopCamera, videoRef, mirroredRef } = camera

  const [photos, setPhotos] = useState<(Photo | null)[]>(() => Array(SLOT_COUNT).fill(null))
  const photosRef = useRef(photos)
  const [phase, setPhase] = useState<Phase>('idle')
  const [activeSlot, setActiveSlot] = useState<number | null>(null)
  const [count, setCount] = useState<number | null>(null)
  const [shot, setShot] = useState<{ index: number; total: number } | null>(null)
  const [flash, setFlash] = useState<{ slot: number; key: number } | null>(null)
  /** True for a moment after each shot, so the new photo shows instead of the live camera. */
  const [review, setReview] = useState(false)
  const [strip, setStrip] = useState<Strip | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pickTargetRef = useRef<number | null>(null)
  const dragTipShownRef = useRef(false)

  const filled = photos.filter(Boolean).length
  const complete = filled === SLOT_COUNT
  const cameraBlocked = camera.error !== null && BLOCKING_ERRORS.includes(camera.error)

  const emptySlots = () =>
    photosRef.current.flatMap((p, i) => (p ? [] : [i]))

  const setPhoto = useCallback((slot: number, blob: Blob, pos: Pos | null) => {
    const next = [...photosRef.current]
    const old = next[slot]
    next[slot] = { url: URL.createObjectURL(blob), pos }
    photosRef.current = next
    setPhotos(next)
    if (old) revokeLater(old.url)
  }, [])

  // ── Finished strip ────────────────────────────────────────────────────────
  // Built as soon as all photos exist, so Share can run instantly inside the tap
  // (iOS Safari refuses navigator.share() after slow async work).
  useEffect(() => {
    setStrip(null)
    if (!photos.every(Boolean)) return
    let cancelled = false
    composeStrip(photos.map((p) => ({ url: p!.url, pos: p!.pos })))
      .then((blob) => {
        if (cancelled) return
        const file = new File([blob], OUTPUT.filename, { type: 'image/jpeg', lastModified: Date.now() })
        setStrip({ url: URL.createObjectURL(blob), file, canShare: canShareFile(file) })
      })
      .catch((err) => {
        if (cancelled) return
        console.error(err)
        setNotice({ tone: 'error', text: 'Could not build your photostrip. Please try again.' })
      })
    return () => {
      cancelled = true
    }
  }, [photos])

  useEffect(() => {
    if (!strip) return
    return () => void revokeLater(strip.url)
  }, [strip])

  // ── Camera run ────────────────────────────────────────────────────────────
  const resetRun = useCallback(() => {
    setReview(false)
    setCount(null)
    setShot(null)
    setActiveSlot(null)
    setPhase('idle')
  }, [])

  const cancel = useCallback(() => {
    abortRef.current?.abort(new DOMException('Cancelled', 'AbortError'))
    abortRef.current = null
    stopCamera()
    resetRun()
  }, [stopCamera, resetRun])

  const runShots = useCallback(
    async (slots: number[]) => {
      abortRef.current?.abort(new DOMException('Cancelled', 'AbortError'))
      const run = new AbortController()
      abortRef.current = run
      const { signal } = run
      setPhase('shooting')

      try {
        for (let k = 0; k < slots.length; k++) {
          const slot = slots[k]
          setActiveSlot(slot)
          setShot({ index: k + 1, total: slots.length })
          setReview(false)
          // The close-up glides to this window; let it settle before counting down.
          if (k > 0) await wait(TIMING.betweenShotsMs, signal)

          for (let n = TIMING.countdownSeconds; n > 0; n--) {
            setCount(n)
            await wait(1000, signal)
          }
          setCount(null)

          const video = videoRef.current
          if (!video) throw new Error('Camera is not ready')
          const blob = await cropToSlot(video, FRAME.slots[slot], mirroredRef.current)
          if (signal.aborted) return
          setPhoto(slot, blob, null)
          setFlash({ slot, key: performance.now() })
          setReview(true)
          await wait(TIMING.showShotMs, signal)
        }
      } catch (err) {
        if (!isAbort(err)) {
          console.error(err)
          setNotice({ tone: 'error', text: 'Something went wrong taking the photo. Please try again.' })
        }
      } finally {
        if (abortRef.current === run) {
          abortRef.current = null
          stopCamera()
          resetRun()
        }
      }
    },
    [videoRef, mirroredRef, setPhoto, stopCamera, resetRun],
  )

  // ── Gallery ───────────────────────────────────────────────────────────────
  /** Opens the photo picker. `slot` = replace that photo; null = fill empty slots. */
  const choosePhoto = useCallback((slot: number | null = null) => {
    const input = fileInputRef.current
    if (!input) return
    pickTargetRef.current = slot
    input.multiple = slot === null
    input.value = ''
    input.click()
  }, [])

  const onFilesPicked = useCallback(
    async (files: FileList | null) => {
      if (!files?.length) return
      const target = pickTargetRef.current
      const slots = target !== null ? [target] : emptySlots()
      const picked = Array.from(files).slice(0, slots.length)
      let failed = false
      for (const [k, file] of picked.entries()) {
        try {
          setPhoto(slots[k], await fileToGalleryPhoto(file, FRAME.slots[slots[k]]), CENTER)
        } catch (err) {
          console.error(err)
          failed = true
          setNotice({ tone: 'error', text: `Couldn't open “${file.name}”. Try a different photo.` })
        }
      }
      if (!failed && !dragTipShownRef.current) {
        dragTipShownRef.current = true
        setNotice({ tone: 'info', text: 'Tip: drag a gallery photo to choose which part shows in the frame.' })
      }
    },
    [setPhoto],
  )

  /** Saves where a dragged gallery photo now sits in its window (rebuilds the strip). */
  const reframe = useCallback((slot: number, pos: Pos) => {
    const photo = photosRef.current[slot]
    if (!photo?.pos) return
    const next = [...photosRef.current]
    next[slot] = { ...photo, pos }
    photosRef.current = next
    setPhotos(next)
  }, [])

  // ── Actions ───────────────────────────────────────────────────────────────
  /** Starts the camera; on failure shows why. `slot` = what it was opened for. */
  const startCam = useCallback(
    async (slot: number | null, run: typeof startCamera = startCamera) => {
      const result = await run()
      if (result === 'live') return true
      if (result !== 'cancelled') setNotice(cameraNotice(result, slot))
      return false
    },
    [startCamera],
  )

  const openCamera = useCallback(async () => {
    const [first] = emptySlots()
    if (first === undefined) return
    setNotice(null)
    setActiveSlot(first)
    setPhase('ready')
    if (!(await startCam(null))) resetRun()
  }, [startCam, resetRun])

  const flipCamera = useCallback(() => startCam(null, camera.flip), [startCam, camera.flip])

  const startShooting = useCallback(() => {
    const slots = emptySlots()
    if (slots.length) void runShots(slots)
  }, [runShots])

  const retake = useCallback(
    async (slot: number) => {
      setNotice(null)
      // Camera can't work here — go straight to the gallery (must happen inside the tap).
      if (cameraBlocked) return choosePhoto(slot)
      cancel()
      setActiveSlot(slot)
      setShot({ index: 1, total: 1 })
      setPhase('shooting')
      if (!(await startCam(slot))) return resetRun()
      await runShots([slot])
    },
    [cameraBlocked, choosePhoto, cancel, startCam, resetRun, runShots],
  )

  const startOver = useCallback(() => {
    cancel()
    photosRef.current.forEach((p) => p && revokeLater(p.url))
    const empty = Array<Photo | null>(SLOT_COUNT).fill(null)
    photosRef.current = empty
    setPhotos(empty)
    setNotice(null)
  }, [cancel])

  const download = useCallback(() => {
    if (!strip) return
    const a = document.createElement('a')
    a.href = strip.url
    a.download = OUTPUT.filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    if (isIOS) {
      setNotice({
        tone: 'info',
        text: 'Saved to your Downloads in the Files app. To save it to Photos, tap Share → Save Image.',
      })
    }
  }, [strip])

  const dismissNotice = useCallback(() => setNotice(null), [])

  /** Runs a notice's button. Called inside the tap, so the photo picker may open. */
  const onNoticeAction = useCallback(
    (action: NoticeAction) => {
      setNotice(null)
      if (action.kind === 'choose-photo') choosePhoto(action.slot)
      else if (action.slot === null) void openCamera()
      else void retake(action.slot)
    },
    [choosePhoto, openCamera, retake],
  )

  const share = useCallback(async () => {
    if (!strip) return
    try {
      // Files only: adding text/title makes some apps (e.g. Instagram) drop the image.
      await navigator.share({ files: [strip.file] })
    } catch (err) {
      if (!isAbort(err)) {
        console.error(err)
        setNotice({ tone: 'error', text: "Sharing didn't work here. Use Download photo instead." })
      }
    }
  }, [strip])

  // Camera dropped out mid-run or while waiting for "Start" (e.g. another app took it).
  useEffect(() => {
    if (phase !== 'idle' && camera.status === 'off') cancel()
  }, [phase, camera.status, cancel])

  // Stop the camera if the user leaves the page or switches apps mid-run.
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) cancel()
    }
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', cancel)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', cancel)
    }
  }, [cancel])

  return {
    camera,
    photos,
    filled,
    complete,
    phase,
    activeSlot,
    count,
    shot,
    flash,
    review,
    strip,
    notice,
    cameraBlocked,
    fileInputRef,
    dismissNotice,
    onNoticeAction,
    openCamera,
    flipCamera,
    startShooting,
    retake,
    cancel,
    startOver,
    choosePhoto,
    onFilesPicked,
    reframe,
    download,
    share,
  }
}

export type Booth = ReturnType<typeof useBooth>
