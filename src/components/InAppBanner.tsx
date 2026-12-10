import { ExternalLink, X } from 'lucide-react'
import { useState } from 'react'
import { inAppBrowser, isAndroid, isIOS, openInChromeUrl } from '../lib/device'

/**
 * Shown inside Instagram / Facebook / TikTok… browsers, where the camera,
 * downloads and the share menu are often blocked.
 */
export function InAppBanner() {
  const [open, setOpen] = useState(inAppBrowser !== null)
  if (!open || !inAppBrowser) return null

  return (
    <div className="mx-auto mb-2.5 flex w-full max-w-[560px] shrink-0 items-center gap-2.5 rounded-2xl border-2 border-booth-ink bg-white px-3 py-2 text-[13px] leading-snug text-booth-ink">
      <ExternalLink className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        {isAndroid ? (
          <>
            Inside {inAppBrowser}? For the camera and saving,{' '}
            <a href={openInChromeUrl()} className="font-semibold underline underline-offset-2">
              open in Chrome
            </a>
            .
          </>
        ) : (
          <>
            Inside {inAppBrowser}? For the camera and saving, tap <b>•••</b> and choose{' '}
            <b>Open in {isIOS ? 'Safari' : 'browser'}</b>.
          </>
        )}
      </p>
      <button type="button" aria-label="Dismiss" className="-m-1 rounded-lg p-1" onClick={() => setOpen(false)}>
        <X className="size-4" />
      </button>
    </div>
  )
}
