import { useEffect } from 'react'
import { Controls } from './components/Controls'
import { InAppBanner } from './components/InAppBanner'
import { PhotoStrip } from './components/PhotoStrip'
import { ROTATE_HINT_QUERY, RotateHint } from './components/RotateHint'
import { Toast } from './components/Toast'
import { CARD_PADDING_RATIO, FRAME } from './config'
import { useBooth } from './hooks/useBooth'
import { useFitSize } from './hooks/useFitSize'
import { loadFrame } from './lib/image'

export default function App() {
  const booth = useBooth()
  const [stripAreaRef, size] = useFitSize(FRAME.width / FRAME.height, CARD_PADDING_RATIO)
  const { cancel } = booth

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

        {/* The strip fills whatever space is left and never overflows it. */}
        <div ref={stripAreaRef} className="relative min-h-0 min-w-0 flex-1">
          <div className="absolute inset-0 flex items-center justify-center tab:justify-end">
            <div
              className="bg-white shadow-[0_14px_40px_-8px_rgb(90_20_35/0.35)]"
              style={{ padding: size.padding, borderRadius: size.padding * 1.3 }}
            >
              <PhotoStrip
                width={size.width}
                height={size.height}
                photos={booth.photos}
                videoRef={booth.camera.videoRef}
                activeSlot={booth.activeSlot}
                cameraStatus={booth.camera.status}
                mirrored={booth.camera.mirrored}
                count={booth.count}
                flash={booth.flash}
                finalUrl={booth.phase === 'idle' && booth.strip ? booth.strip.url : null}
              />
            </div>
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
