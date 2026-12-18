/** Responsive, row-virtualised grid for album / artist cards. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

export function VirtualGrid<T>({
  items,
  scrollRef,
  minWidth = 164,
  gap = 20,
  captionHeight = 46,
  getKey,
  render
}: {
  items: T[]
  scrollRef: RefObject<HTMLDivElement | null>
  minWidth?: number
  gap?: number
  captionHeight?: number
  getKey: (item: T) => string | number
  render: (item: T, width: number) => ReactNode
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [offset, setOffset] = useState(0)

  // A plain effect, not a layout effect: the parent view attaches its scroll ref after children's layout effects run.
  useEffect(() => {
    const el = ref.current
    const scroller = scrollRef.current
    if (!el || !scroller) return
    const measure = () => {
      setWidth(el.clientWidth)
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      setOffset((o) => (Math.abs(o - top) > 0.5 ? top : o))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (scroller.firstElementChild) ro.observe(scroller.firstElementChild)
    return () => ro.disconnect()
  }, [scrollRef])

  const cols = Math.max(1, Math.floor((width + gap) / (minWidth + gap)))
  const itemW = cols > 0 && width > 0 ? (width - gap * (cols - 1)) / cols : minWidth
  const rowH = itemW + captionHeight + gap
  const rows = Math.ceil(items.length / cols)

  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: 3,
    scrollMargin: offset
  })

  useLayoutEffect(() => virtualizer.measure(), [rowH, virtualizer])

  return (
    <div ref={ref} className="vgrid" style={{ height: rows * rowH }}>
      {width > 0 &&
        virtualizer.getVirtualItems().map((vr) => (
          <div
            key={vr.index}
            className="vgrid-row"
            style={{ transform: `translateY(${vr.index * rowH}px)`, gridTemplateColumns: `repeat(${cols}, ${itemW}px)`, gap }}
          >
            {items.slice(vr.index * cols, vr.index * cols + cols).map((it) => (
              <div key={getKey(it)}>{render(it, itemW)}</div>
            ))}
          </div>
        ))}
    </div>
  )
}
