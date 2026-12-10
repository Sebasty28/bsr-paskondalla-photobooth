import { useCallback, useEffect, useRef, useState } from 'react'

export type CameraStatus = 'off' | 'starting' | 'live'
export type CameraError = 'insecure' | 'unsupported' | 'denied' | 'notfound' | 'busy' | 'unknown'
/** 'cancelled' = stop() or a newer start() took over while this one was waiting. */
export type StartResult = 'live' | 'cancelled' | CameraError
type Facing = 'user' | 'environment'

/** Errors where retrying the camera won't help, so we go straight to the gallery. */
export const BLOCKING_ERRORS: readonly CameraError[] = ['insecure', 'unsupported', 'denied', 'notfound']

function toCameraError(err: unknown): CameraError {
  const name = err instanceof Error || err instanceof DOMException ? err.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'notfound'
    case 'NotReadableError':
    case 'TrackStartError':
      return 'busy'
    default:
      return 'unknown'
  }
}

/** Resolves once the video knows its frame size (needed before we can capture). */
function waitForVideoSize(video: HTMLVideoElement, timeoutMs = 4000) {
  return new Promise<void>((resolve, reject) => {
    const started = performance.now()
    const check = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) return resolve()
      if (performance.now() - started > timeoutMs) return reject(new Error('Camera did not start'))
      requestAnimationFrame(check)
    }
    check()
  })
}

/**
 * Owns one <video> element (attach `videoRef`) and the camera stream feeding it.
 * The element stays mounted the whole time; the booth just moves it between slots.
 */
export function useCamera() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const requestRef = useRef(0)
  const facingRef = useRef<Facing>('user')
  const mirroredRef = useRef(true)

  const [status, setStatus] = useState<CameraStatus>('off')
  const [error, setError] = useState<CameraError | null>(null)
  const [mirrored, setMirrored] = useState(true)
  const [canFlip, setCanFlip] = useState(false)

  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    const video = videoRef.current
    if (video) video.srcObject = null
  }, [])

  const stop = useCallback(() => {
    requestRef.current++ // cancels a start() that is still waiting for permission
    release()
    setStatus('off')
  }, [release])

  const start = useCallback(
    async (facing: Facing = facingRef.current): Promise<StartResult> => {
      const request = ++requestRef.current
      const fail = (code: CameraError) => {
        setError(code)
        return code
      }
      if (!window.isSecureContext) return fail('insecure')
      if (!navigator.mediaDevices?.getUserMedia) return fail('unsupported')

      release()
      setError(null)
      setStatus('starting')

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        })
        if (request !== requestRef.current) {
          stream.getTracks().forEach((t) => t.stop())
          return 'cancelled'
        }
        streamRef.current = stream

        const video = videoRef.current
        if (!video) throw new Error('Video element missing')
        video.muted = true
        video.setAttribute('playsinline', '')
        video.srcObject = stream
        await video.play()
        await waitForVideoSize(video)
        if (request !== requestRef.current) return 'cancelled'

        const track = stream.getVideoTracks()[0]
        const actual = track?.getSettings().facingMode
        // Laptops/webcams often don't report a facing mode; treat them as selfie cameras.
        const mirror = actual ? actual === 'user' : facing === 'user'
        mirroredRef.current = mirror
        setMirrored(mirror)
        facingRef.current = facing

        track?.addEventListener('ended', () => {
          if (streamRef.current === stream) stop()
        })
        navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => setCanFlip(devices.filter((d) => d.kind === 'videoinput').length > 1))
          .catch(() => setCanFlip(false))

        setStatus('live')
        return 'live'
      } catch (err) {
        if (request !== requestRef.current) return 'cancelled'
        console.error('Camera error', err)
        release()
        setStatus('off')
        return fail(toCameraError(err))
      }
    },
    [release, stop],
  )

  const flip = useCallback(
    () => start(facingRef.current === 'user' ? 'environment' : 'user'),
    [start],
  )

  const clearError = useCallback(() => setError(null), [])

  useEffect(() => stop, [stop])

  return {
    videoRef,
    status,
    error,
    mirrored,
    /** Read inside async code where the state value could be stale. */
    mirroredRef,
    canFlip,
    start,
    stop,
    flip,
    clearError,
  }
}

export type Camera = ReturnType<typeof useCamera>
