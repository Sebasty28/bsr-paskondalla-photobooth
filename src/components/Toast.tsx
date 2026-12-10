import { CircleAlert, Info, X } from 'lucide-react'
import { useEffect } from 'react'
import type { Notice, NoticeAction } from '../hooks/useBooth'

type Props = {
  notice: Notice
  onDismiss: () => void
  onAction: (action: NoticeAction) => void
}

/** Floats over the top of the screen so the layout below never shifts. */
export function Toast({ notice, onDismiss, onAction }: Props) {
  const isError = notice.tone === 'error'

  // Tips fade away on their own; errors stay until dismissed or acted on.
  useEffect(() => {
    if (isError) return
    const t = setTimeout(onDismiss, 8000)
    return () => clearTimeout(t)
  }, [isError, notice, onDismiss])

  const Icon = isError ? CircleAlert : Info

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className="animate-toast pointer-events-auto flex w-full max-w-[420px] items-start gap-2.5 rounded-2xl border-2 border-booth-ink bg-white p-3 text-sm text-booth-ink shadow-[0_4px_0_var(--color-booth-ink)]"
    >
      <Icon className={`mt-px size-5 shrink-0 ${isError ? 'text-booth-red' : ''}`} />
      <div className="min-w-0 flex-1">
        <p className="leading-snug">{notice.text}</p>
        {notice.action && (
          <button
            type="button"
            className="mt-2 rounded-xl bg-booth-ink px-3 py-1.5 font-semibold text-white active:scale-95"
            onClick={() => onAction(notice.action!)}
          >
            {notice.action.label}
          </button>
        )}
      </div>
      <button type="button" aria-label="Dismiss" className="-m-1 rounded-lg p-1 active:bg-booth-lilac" onClick={onDismiss}>
        <X className="size-5" />
      </button>
    </div>
  )
}
