const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent

export const isIOS =
  /iPad|iPhone|iPod/.test(ua) ||
  // iPadOS reports itself as a Mac
  (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isAndroid = /Android/i.test(ua)

/** iPhone / iPod or an Android phone (Android tablets leave "Mobile" out of their user agent). */
export const isPhone = /iPhone|iPod/.test(ua) || (isAndroid && /Mobile/i.test(ua))

/** A computer: not iOS / iPadOS and not Android. */
export const isDesktop = !isIOS && !isAndroid

/**
 * Social apps open links in their own built-in browser, which often blocks the
 * camera, downloads and the share menu. We detect the common ones to suggest
 * opening the page in Safari / Chrome instead.
 */
function detectInAppBrowser(): string | null {
  if (/Instagram/i.test(ua)) return 'Instagram'
  if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A|Messenger/i.test(ua)) return 'Facebook'
  if (/musical_ly|BytedanceWebview|TikTok|trill/i.test(ua)) return 'TikTok'
  if (/\bLine\//i.test(ua)) return 'LINE'
  if (/Snapchat/i.test(ua)) return 'Snapchat'
  if (/Twitter/i.test(ua)) return 'X'
  if (/LinkedInApp/i.test(ua)) return 'LinkedIn'
  return null
}

export const inAppBrowser = detectInAppBrowser()

/** Android only: a link that asks the system to reopen this page in Chrome. */
export function openInChromeUrl() {
  const { host, pathname, search, hash } = window.location
  return `intent://${host}${pathname}${search}${hash}#Intent;scheme=https;package=com.android.chrome;end`
}

export function canShareFile(file: File) {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

export const debugSlots =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug')
