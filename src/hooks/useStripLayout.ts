import { useLayoutEffect, useRef, useState } from 'react'
import { CARD_PADDING_PX, FRAME } from '../config'

/** In a close-up, the photo window fills at most this share of the space; the rest shows the frame around it. */
const FOCUS_FILL_W = 0.94
const FOCUS_FILL_H = 0.82

const RATIO = FRAME.width / FRAME.height
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/**
 * Sizes the photostrip card for the space `ref` is attached to, in two views:
 *
 * - whole strip (`focusSlot` null): the card fits entirely, like `object-fit: contain`
 * - close-up on one window: the card fills the space and the strip is zoomed
 *   and panned so that window sits in the middle, as large as possible
 *
 * The strip is always rendered at the close-up size (`baseWidth`), so the live
 * camera stays sharp, and is scaled down with a transform for the whole view.
 * The card's size and the strip's transform animate together between views.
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
  const innerW = Math.max(0, space.w - 2 * padding)
  const innerH = Math.max(0, space.h - 2 * padding)

  // Whole strip: as large as fits inside the card's white border.
  const fullW = Math.max(0, Math.floor(Math.min(innerW, innerH * RATIO)))
  const fullH = Math.floor(fullW / RATIO)
  const clipRadius = Math.max(4, fullW * 0.035)

  // Close-up size (every window is the same size, so window 1 decides it).
  const sizing = FRAME.slots[0]
  const slotW = Math.min(innerW * FOCUS_FILL_W, innerH * FOCUS_FILL_H * (sizing.w / sizing.h))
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
    clipW = Math.min(innerW, baseWidth)
    clipH = Math.min(innerH, baseHeight)
    scale = 1
    // Centre the window, but never show past the strip's own edges.
    x = clamp(clipW / 2 - (slot.x + slot.w / 2) * k, clipW - baseWidth, 0)
    y = clamp(clipH / 2 - (slot.y + slot.h / 2) * k, clipH - baseHeight, 0)
  }

  return {
    ref,
    /** False until the first measurement has been painted (skip the intro animation). */
    animate,
    padding,
    /** Card size including its white padding. */
    cardWidth: clipW + 2 * padding,
    cardHeight: clipH + 2 * padding,
    // Outer corner = inner corner + border, so the white border is even all the way round.
    cardRadius: clipRadius + padding,
    clipRadius,
    baseWidth,
    baseHeight,
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
  }
}
