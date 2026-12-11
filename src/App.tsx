import { useEffect, useState } from 'react'
import { ControlPanel, StatusBar } from './components/Controls'
import { FilterSheet } from './components/FilterSheet'
import { InAppBanner } from './components/InAppBanner'
import { PhotoStrip } from './components/PhotoStrip'
import { ROTATE_HINT_QUERY, RotateHint } from './components/RotateHint'
import { Toast } from './components/Toast'
import { TIMING } from './config'
import { useBooth } from './hooks/useBooth'
import { useMediaQuery } from './hooks/useMediaQuery'
import { isDesktop, isPhone } from './lib/device'
import { PANEL_GAP, STATUS_GAP, useStripLayout } from './hooks/useStripLayout'
import { loadFrame } from './lib/image'

const CARD_SHADOW = 'shadow-[0_14px_40px_-8px_rgb(90_20_35/0.35)]'

const reducedMotion =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function App() {
  const booth = useBooth()
  // Close-up on a gallery photo being edited, and on the window being shot on computers and on
  // iPads / tablets held sideways. Phones and upright tablets shoot in the whole-strip view.
  const portrait = useMediaQuery('(orientation: portrait)')
  const cameraCloseUp = isDesktop || (!isPhone && !portrait)
  const layout = useStripLayout(
    booth.phase === 'idle' ? booth.editSlot : cameraCloseUp ? booth.activeSlot : null,
  )
  const { cancel } = booth
  const [filtersOpen, setFiltersOpen] = useState(false)

  // The filter sheet belongs to "camera on, waiting for Start"; close it once shooting starts or the camera stops.
  useEffect(() => {
    if (booth.phase !== 'ready') setFiltersOpen(false)
  }, [booth.phase])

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

      {/*
        The photostrip card and the button card (under it on phones, beside it on
        tablets). Together they fill whatever space is left and never overflow.
        While the camera is on, the strip zooms into the window being shot.
      */}
      <main ref={layout.ref} className="relative min-h-0 flex-1">
        <h1 className="sr-only">Paskondalla Photobooth</h1>
        <div className="absolute inset-0 flex flex-col items-center justify-center" style={{ gap: STATUS_GAP }}>
          <section
            aria-label="Photobooth"
            className={`flex shrink-0 ${layout.mode === 'side' ? 'flex-row' : 'flex-col items-center'}`}
            style={{
              width: layout.groupWidth,
              height: layout.groupHeight,
              gap: PANEL_GAP,
              transition: zoomTransition('width', 'height'),
            }}
          >
            <figure
              aria-label="Photostrip preview"
              className={`shrink-0 bg-white ${CARD_SHADOW}`}
              style={{
                width: layout.stripBoxWidth,
                height: layout.stripBoxHeight,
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
                    finalUrl={booth.phase === 'idle' && booth.editSlot === null && booth.strip ? booth.strip.url : null}
                    editSlot={booth.phase === 'idle' ? booth.editSlot : null}
                    onReframe={booth.phase === 'idle' ? booth.reframe : undefined}
                    onEdit={booth.phase === 'idle' ? booth.editPhoto : undefined}
                    filter={booth.filter}
                    filterRuntime={booth.filterRuntime}
                  />
                </div>
              </div>
            </figure>
            <div
              className={`flex shrink-0 flex-col overflow-hidden bg-white ${CARD_SHADOW}`}
              style={{
                width: layout.panelWidth,
                height: layout.panelHeight,
                borderRadius: layout.cardRadius + 4,
                transition: zoomTransition('width', 'height'),
              }}
            >
              <ControlPanel booth={booth} mode={layout.mode} onOpenFilters={() => setFiltersOpen(true)} />
            </div>
          </section>

          {layout.mode === 'stacked' && (
            <div className="shrink-0" style={{ width: layout.groupWidth, transition: zoomTransition('width') }}>
              <StatusBar booth={booth} />
            </div>
          )}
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

      {filtersOpen && <FilterSheet booth={booth} onClose={() => setFiltersOpen(false)} />}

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
