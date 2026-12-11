import { useLayoutEffect, useRef, useState } from 'react'
import { CARD_PADDING_PX, FRAME } from '../config'

/** Button card under the strip on phones: row 1 (48px) + row 2 (44px). */
export const PANEL_HEIGHT = 92
/** Button card beside the strip on tablets. */
export const PANEL_WIDTH = 300
/** Space between the photostrip card and the button card. */
export const PANEL_GAP = 10
/** On phones the button card may be wider than the strip (room for its labels), up to this. */
export const PANEL_MAX_WIDTH = 400
/** "Start over / 2 of 3" row under the card on phones, and the gap above it. */
export const STATUS_HEIGHT = 32
export const STATUS_GAP = 8

/** In a close-up, the photo window fills at most this share of the space; the rest shows the frame around it. */
const FOCUS_FILL_W = 0.94
const FOCUS_FILL_H = 0.82

const RATIO = FRAME.width / FRAME.height
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const fit = (w: number, h: number) => Math.max(0, Math.floor(Math.min(w, h * RATIO)))

export type CardMode = 'stacked' | 'side'

/**
 * Sizes the photostrip card and the button card next to it for the space `ref`
 * is attached to.
 *
 * Two arrangements, whichever gives the bigger strip:
 * - stacked (phones): button card under the strip card, status row below that
 * - side (tablets):   button card to the right of the strip card
 *
 * And two views of the strip:
 * - whole strip (`focusSlot` null): fits entirely, like `object-fit: contain`
 * - close-up on one window: the strip area grows to fill the space and the
 *   strip is zoomed and panned so that window sits in the middle
 *
 * The strip is always rendered at the close-up size (`baseWidth`), so the live
 * camera stays sharp, and is scaled down with a transform for the whole view.
 */
export function useStripLayout(focusSlot: number | null) {
  const ref = useRef<HTMLDivElement>(null)
  const [space, setSpace] = useState({ w: 0, h: 0 })
  const [animate, setAnimate] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const { width, height } = el.getBoundingClientRect()
      const w = Math.floor(width)
      const h = Math.floor(height)
      setSpace((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    // No animation for the very first placement.
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)))
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [])

  const padding = CARD_PADDING_PX

  // Room for the strip itself (inside its 3px white border) in each arrangement.
  const stacked = {
    w: Math.max(0, space.w - 2 * padding),
    h: Math.max(0, space.h - STATUS_GAP - STATUS_HEIGHT - PANEL_GAP - PANEL_HEIGHT - 2 * padding),
  }
  const side = {
    w: Math.max(0, space.w - PANEL_GAP - PANEL_WIDTH - 2 * padding),
    h: Math.max(0, space.h - 2 * padding),
  }
  const mode: CardMode = space.w >= 600 && fit(side.w, side.h) > fit(stacked.w, stacked.h) ? 'side' : 'stacked'
  const inner = mode === 'side' ? side : stacked

  // Whole strip.
  const fullW = fit(inner.w, inner.h)
  const fullH = Math.floor(fullW / RATIO)
  const clipRadius = Math.max(4, fullW * 0.03)

  // Close-up size (every window is the same size, so window 1 decides it).
  const sizing = FRAME.slots[0]
  const slotW = Math.min(inner.w * FOCUS_FILL_W, inner.h * FOCUS_FILL_H * (sizing.w / sizing.h))
  const baseWidth = Math.max(fullW, Math.round((slotW * FRAME.width) / sizing.w))
  const baseHeight = Math.round(baseWidth / RATIO)

  let clipW = fullW
  let clipH = fullH
  let x = 0
  let y = 0
  let scale = baseWidth ? fullW / baseWidth : 1

  if (focusSlot !== null && baseWidth > fullW) {
    const slot = FRAME.slots[focusSlot]
    const k = baseWidth / FRAME.width
    clipW = Math.min(inner.w, baseWidth)
    clipH = Math.min(inner.h, baseHeight)
    scale = 1
    // Centre the window, but never show past the strip's own edges.
    x = clamp(clipW / 2 - (slot.x + slot.w / 2) * k, clipW - baseWidth, 0)
    y = clamp(clipH / 2 - (slot.y + slot.h / 2) * k, clipH - baseHeight, 0)
  }

  const stripBoxW = clipW + 2 * padding
  const stripBoxH = clipH + 2 * padding
  // Stacked: the button card spans the screen (up to PANEL_MAX_WIDTH), never narrower than the strip.
  const stackedPanelW = Math.max(stripBoxW, Math.min(space.w, PANEL_MAX_WIDTH))

  return {
    ref,
    mode,
    /** False until the first measurement has been painted (skip the intro animation). */
    animate,
    padding,
    /** Both cards together: the strip card plus the button card, with the gap between. */
    groupWidth: mode === 'side' ? stripBoxW + PANEL_GAP + PANEL_WIDTH : stackedPanelW,
    groupHeight: mode === 'side' ? stripBoxH : stripBoxH + PANEL_GAP + PANEL_HEIGHT,
    /** The button card. */
    panelWidth: mode === 'side' ? PANEL_WIDTH : stackedPanelW,
    panelHeight: mode === 'side' ? stripBoxH : PANEL_HEIGHT,
    // Outer corner = inner corner + border, so the white border is even all the way round.
    cardRadius: clipRadius + padding,
    /** The strip's part of the card, including its white border. */
    stripBoxWidth: stripBoxW,
    stripBoxHeight: stripBoxH,
    clipRadius,
    baseWidth,
    baseHeight,
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
  }
}
