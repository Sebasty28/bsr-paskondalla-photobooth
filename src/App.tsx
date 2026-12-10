import { useEffect } from 'react'
import { Controls } from './components/Controls'
import { InAppBanner } from './components/InAppBanner'
import { PhotoStrip } from './components/PhotoStrip'
import { ROTATE_HINT_QUERY, RotateHint } from './components/RotateHint'
import { Toast } from './components/Toast'
import { TIMING } from './config'
import { useBooth } from './hooks/useBooth'
import { useStripLayout } from './hooks/useStripLayout'
import { loadFrame } from './lib/image'

const reducedMotion =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function App() {
  const booth = useBooth()
  // Close-up on the active window whenever the camera is on (waiting for Start, or shooting).
  const layout = useStripLayout(booth.phase === 'idle' ? null : booth.activeSlot)
  const { cancel } = booth

  const zoomTransition = (...props: string[]) =>
    layout.animate && !reducedMotion
      ? props.map((p) => `${p} ${TIMING.zoomMs}ms cubic-bezier(0.22, 1, 0.36, 1)`).join(', ')
      : 'none'

  // Warm up the frame artwork so the final strip is ready the moment photo 3 lands.
  useEffect(() => {
    loadFrame().catch(() => {})
  }, [])

  // Turning a phone sideways covers the booth with a hint, so stop any camera run.
  useEffect(() => {
    const mq = window.matchMedia(ROTATE_HINT_QUERY)
    const onChange = () => mq.matches && cancel()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [cancel])

  return (
    <div className="safe-pad fixed inset-0 flex flex-col">
      <InAppBanner />

      <main className="flex min-h-0 flex-1 flex-col gap-3 tab:flex-row tab:gap-10">
        <h1 className="sr-only">Paskondalla Photobooth</h1>

        {/*
          The strip fills whatever space is left and never overflows it.
          While the camera is on it zooms into the window being shot; otherwise it shows all three.
        */}
        <div ref={layout.ref} className="relative min-h-0 min-w-0 flex-1">
          <div className="absolute inset-0 flex items-center justify-center tab:justify-end">
            <section
              aria-label="Photostrip preview"
              className="bg-white shadow-[0_14px_40px_-8px_rgb(90_20_35/0.35)]"
              style={{
                width: layout.cardWidth,
                height: layout.cardHeight,
                padding: layout.padding,
                borderRadius: layout.cardRadius,
                transition: zoomTransition('width', 'height'),
              }}
            >
              <div className="relative isolate h-full w-full overflow-hidden" style={{ borderRadius: layout.clipRadius }}>
                <div
                  className="absolute top-0 left-0 origin-top-left"
                  style={{ transform: layout.transform, transition: zoomTransition('transform') }}
                >
                  <PhotoStrip
                    width={layout.baseWidth}
                    height={layout.baseHeight}
                    photos={booth.photos}
                    videoRef={booth.camera.videoRef}
                    activeSlot={booth.activeSlot}
                    cameraStatus={booth.camera.status}
                    mirrored={booth.camera.mirrored}
                    count={booth.count}
                    flash={booth.flash}
                    review={booth.review}
                    finalUrl={booth.phase === 'idle' && booth.strip ? booth.strip.url : null}
                    onReframe={booth.phase === 'idle' ? booth.reframe : undefined}
                  />
                </div>
              </div>
            </section>
          </div>
        </div>

        <div className="flex shrink-0 justify-center tab:min-w-0 tab:flex-1 tab:items-center tab:justify-start">
          <div className="w-full max-w-[420px] tab:max-w-[340px]">
            <Controls booth={booth} />
          </div>
        </div>
      </main>

      {booth.notice && (
        <div
          className="pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4"
          style={{ top: 'max(0.75rem, env(safe-area-inset-top))' }}
        >
          <Toast
            key={booth.notice.text}
            notice={booth.notice}
            onDismiss={booth.dismissNotice}
            onAction={booth.onNoticeAction}
          />
        </div>
      )}

      <RotateHint />

      <input
        ref={booth.fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => void booth.onFilesPicked(e.target.files)}
      />
    </div>
  )
}
