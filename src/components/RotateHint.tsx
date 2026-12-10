import { Smartphone } from 'lucide-react'

/** Visible only on phones held sideways (see `.rotate-hint` in index.css). */
export function RotateHint() {
  return (
    <div className="rotate-hint fixed inset-0 z-50 flex-col items-center justify-center gap-3 bg-booth-pink p-6 text-center text-booth-ink">
      <Smartphone className="size-12" strokeWidth={1.75} />
      <p className="text-lg font-bold">Turn your phone upright</p>
      <p className="text-sm text-booth-ink/75">The photobooth works best in portrait.</p>
    </div>
  )
}

export const ROTATE_HINT_QUERY = '(orientation: landscape) and (max-height: 500px) and (pointer: coarse)'
