/**
 * Finds faces in the live camera for the face filters, entirely on the device
 * (Google MediaPipe "BlazeFace", short range: faces within ~2 m, several at once).
 *
 * The engine is only downloaded the first time someone picks a face filter:
 * the JS is a separate chunk, and the WebAssembly + model are served by this
 * site (see vite.config.ts and public/mediapipe/).
 */
import type { FaceDetector } from '@mediapipe/tasks-vision'

type Point = { x: number; y: number }

/** One face, in fractions (0–1) of the camera frame, as the camera sees it (not mirrored). */
export type TrackedFace = {
  rightEye: Point
  leftEye: Point
  nose: Point
  mouth: Point
  rightEar: Point
  leftEar: Point
}

let detector: FaceDetector | null = null
let loading: Promise<void> | null = null

/** Loads the face detector once; later calls share the same promise. */
export function loadFaceTracker(): Promise<void> {
  loading ??= (async () => {
    const { FaceDetector, FilesetResolver } = await import('@mediapipe/tasks-vision')
    const base = new URL('mediapipe/', document.baseURI).href
    const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`)
    detector = await FaceDetector.createFromOptions(fileset, {
      // CPU keeps it predictable on iOS Safari; the model is tiny, so it's fast enough.
      baseOptions: { modelAssetPath: `${base}blaze_face_short_range.tflite`, delegate: 'CPU' },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.5,
    })
  })().catch((err) => {
    loading = null
    throw err
  })
  return loading
}

export const faceTrackerReady = () => detector !== null

let lastTimestamp = 0

/** Faces in the current video frame (empty until the tracker has loaded). */
export function detectFaces(video: HTMLVideoElement): TrackedFace[] {
  if (!detector || !video.videoWidth) return []
  // The detector needs strictly increasing timestamps.
  const t = Math.max(performance.now(), lastTimestamp + 1)
  lastTimestamp = t
  const { detections } = detector.detectForVideo(video, t)
  return detections
    .filter((d) => d.keypoints.length >= 6)
    .map(({ keypoints: k }) => ({
      rightEye: k[0],
      leftEye: k[1],
      nose: k[2],
      mouth: k[3],
      rightEar: k[4],
      leftEar: k[5],
    }))
}

const lerp = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const center = (f: TrackedFace) => (f.leftEye.x + f.rightEye.x) / 2

/**
 * Eases new detections toward the previous ones so stickers don't jitter.
 * Faces are matched by position; a new or lost face switches immediately.
 */
export function smoothFaces(prev: TrackedFace[], next: TrackedFace[], amount = 0.55): TrackedFace[] {
  if (prev.length !== next.length) return next
  const a = [...prev].sort((p, q) => center(p) - center(q))
  const b = [...next].sort((p, q) => center(p) - center(q))
  return b.map((face, i) => {
    const old = a[i]
    const t = 1 - amount
    return {
      rightEye: lerp(old.rightEye, face.rightEye, t),
      leftEye: lerp(old.leftEye, face.leftEye, t),
      nose: lerp(old.nose, face.nose, t),
      mouth: lerp(old.mouth, face.mouth, t),
      rightEar: lerp(old.rightEar, face.rightEar, t),
      leftEar: lerp(old.leftEar, face.leftEar, t),
    }
  })
}
