import { useLayoutEffect, useRef, useState } from 'react'

export type FitSize = { width: number; height: number; padding: number }

/**
 * Sizes the photostrip card so it fits entirely inside the element `ref` is
 * attached to (like `object-fit: contain`), whatever the screen size or orientation.
 *
 * The card is the strip plus `paddingRatio × stripWidth` of white on every side, so:
 *   cardWidth  = w · (1 + 2p)
 *   cardHeight = w / ratio + 2p · w
 * and the largest strip width that fits is the smaller of the two limits.
 */
export function useFitSize(ratio: number, paddingRatio: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<FitSize>({ width: 0, height: 0, padding: 0 })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return

    const update = () => {
      const { width: availW, height: availH } = el.getBoundingClientRect()
      const width = Math.max(
        0,
        Math.floor(Math.min(availW / (1 + 2 * paddingRatio), availH / (1 / ratio + 2 * paddingRatio))),
      )
      setSize((prev) =>
        prev.width === width
          ? prev
          : {
              width,
              height: Math.floor(width / ratio),
              padding: Math.floor(width * paddingRatio),
            },
      )
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ratio, paddingRatio])

  return [ref, size] as const
}
