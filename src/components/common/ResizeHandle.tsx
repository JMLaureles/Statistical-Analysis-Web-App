import { useRef } from 'react'

export function ResizeHandle({
  orientation,
  value,
  direction = 1,
  onResize,
  onResizeEnd,
  label,
}: {
  orientation: 'vertical' | 'horizontal'
  value: number
  direction?: 1 | -1
  onResize: (value: number) => void
  onResizeEnd?: () => void
  label: string
}) {
  const drag = useRef<{ coordinate: number; value: number } | null>(null)
  const coordinate = orientation === 'vertical' ? 'clientX' : 'clientY'

  return (
    <div
      className={`resize-handle ${orientation}`}
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      onPointerDown={(event) => {
        drag.current = { coordinate: event[coordinate], value }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (drag.current) onResize(drag.current.value + direction * (event[coordinate] - drag.current.coordinate))
      }}
      onPointerUp={(event) => {
        drag.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        onResizeEnd?.()
      }}
      onKeyDown={(event) => {
        const negativeKey = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp'
        const positiveKey = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown'
        if (event.key === negativeKey || event.key === positiveKey) {
          event.preventDefault()
          const change = event.key === positiveKey ? 16 : -16
          onResize(value + direction * change)
        }
      }}
    />
  )
}
