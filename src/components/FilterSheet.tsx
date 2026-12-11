import { LoaderCircle } from 'lucide-react'
import type { Booth } from '../hooks/useBooth'
import { FILTERS, filterDef } from '../lib/filters'

/**
 * Bottom sheet for picking a camera filter. Picking one applies it to the live
 * camera straight away, so people can try a few before tapping Done.
 */
export function FilterSheet({ booth, onClose }: { booth: Booth; onClose: () => void }) {
  const current = filterDef(booth.filter)
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="dialog" aria-modal aria-label="Filters">
      <button type="button" aria-label="Close filters" className="absolute inset-0 bg-black/25" onClick={onClose} />
      <div
        className="animate-sheet relative w-full max-w-[520px] rounded-t-3xl bg-white px-4 pt-2.5 text-booth-ink shadow-[0_-12px_40px_rgb(0_0_0/0.22)]"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-booth-ink/15" aria-hidden />
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Filters</h2>
          <button
            type="button"
            className="rounded-full bg-booth-ink px-4 py-1.5 text-sm font-semibold text-white active:scale-95"
            onClick={onClose}
          >
            Done
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {FILTERS.map((f) => {
            const selected = booth.filter === f.id
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={selected}
                className={`flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2.5 transition-colors ${
                  selected ? 'bg-booth-lilac ring-2 ring-booth-ink' : 'active:bg-booth-lilac'
                }`}
                onClick={() => booth.setFilter(f.id)}
              >
                <span className="text-3xl leading-none" aria-hidden>
                  {f.icon}
                </span>
                <span className="w-full truncate text-center text-xs font-semibold">{f.label}</span>
              </button>
            )
          })}
        </div>

        <p className="mt-3 flex min-h-5 items-center gap-2 text-[13px] text-booth-ink/70">
          {booth.filterLoading ? (
            <>
              <LoaderCircle className="size-4 animate-spin" /> Getting face filters ready (first time only)…
            </>
          ) : current.usesFace ? (
            'Follows every face up to about 2 m from the camera.'
          ) : current.id === 'snow' ? (
            'Snow falls over every photo.'
          ) : (
            'Pick a filter to try it on the camera.'
          )}
        </p>
      </div>
    </div>
  )
}
