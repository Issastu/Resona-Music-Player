/** Small shared controls. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { artUrl } from '../lib/art'
import { Icon, type IconName } from './Icon'

export function Switch({
  checked,
  onChange,
  disabled,
  label
}: {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  label?: string
}): ReactNode {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="switch"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  )
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  disabled
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  disabled?: boolean
}): ReactNode {
  return (
    <div className="segmented" role="group">
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Select<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  style,
  label
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  disabled?: boolean
  style?: CSSProperties
  label?: string
}): ReactNode {
  return (
    <select
      className="select"
      value={String(value)}
      disabled={disabled}
      style={style}
      aria-label={label}
      onChange={(e) => {
        const opt = options.find((o) => String(o.value) === e.target.value)
        if (opt) onChange(opt.value)
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

/** Native range input with a filled track. `onCommit` fires when the user releases. */
export function Range({
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onChange,
  onCommit,
  disabled,
  label,
  className,
  style,
  alwaysThumb
}: {
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (v: number) => void
  onCommit?: (v: number) => void
  disabled?: boolean
  label?: string
  className?: string
  style?: CSSProperties
  alwaysThumb?: boolean
}): ReactNode {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0
  return (
    <input
      type="range"
      className={`range ${alwaysThumb ? 'always-thumb' : ''} ${className ?? ''}`}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      aria-label={label}
      style={{ ...style, ['--fill' as string]: `${Math.max(0, Math.min(100, pct))}%` }}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
      onKeyUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
    />
  )
}

export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  active,
  size,
  iconSize,
  className,
  tipPos,
  noTip
}: {
  icon: IconName
  label: string
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
  active?: boolean
  size?: 'sm' | 'lg'
  iconSize?: number
  className?: string
  tipPos?: 'below' | 'left'
  noTip?: boolean
}): ReactNode {
  return (
    <button
      type="button"
      className={`icon-btn ${size ?? ''} ${active ? 'on' : ''} ${className ?? ''}`}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      data-tip={noTip ? undefined : label}
      data-tip-pos={tipPos}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={iconSize ?? (size === 'lg' ? 18 : size === 'sm' ? 14 : 16)} />
    </button>
  )
}

export function Artwork({
  id,
  size,
  large,
  round,
  icon = 'album',
  className,
  src
}: {
  id: string | null | undefined
  size: number
  large?: boolean
  round?: boolean
  icon?: IconName
  className?: string
  /** Explicit image URL (e.g. playlist artwork) overriding `id`. */
  src?: string | null
}): ReactNode {
  const url = src ?? artUrl(id, large || size > 200 ? 'lg' : 'sm')
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [url])
  return (
    <div className={`art ${round ? 'round' : ''} ${className ?? ''}`} style={{ width: size, height: size }}>
      {url && !failed ? (
        <img src={url} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <Icon name={icon} size={Math.max(14, Math.min(48, Math.round(size * 0.32)))} strokeWidth={size > 80 ? 1.1 : 1.5} />
      )}
    </div>
  )
}

export function Empty({
  icon,
  title,
  children,
  actions
}: {
  icon?: IconName
  title: string
  children?: ReactNode
  actions?: ReactNode
}): ReactNode {
  return (
    <div className="empty">
      {icon && <Icon name={icon} size={28} strokeWidth={1.2} style={{ color: 'var(--text-3)' }} />}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  )
}

export function Progress({ value, indeterminate }: { value: number; indeterminate?: boolean }): ReactNode {
  return (
    <div
      className={`progress ${indeterminate ? 'indeterminate' : ''}`}
      role="progressbar"
      aria-valuenow={indeterminate ? undefined : Math.round(value * 100)}
    >
      <div style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  )
}

/** Text input that commits on blur / Enter and reverts on Escape. */
export function InlineInput({
  value,
  onCommit,
  placeholder,
  className,
  autoFocus,
  style,
  multiline
}: {
  value: string
  onCommit: (v: string) => void
  placeholder?: string
  className?: string
  autoFocus?: boolean
  style?: CSSProperties
  multiline?: boolean
}): ReactNode {
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (draft !== value) onCommit(draft)
  }
  const props = {
    ref,
    className: `${multiline ? 'textarea' : 'input'} ${className ?? ''}`,
    value: draft,
    placeholder,
    autoFocus,
    style,
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !(multiline && e.shiftKey)) {
        e.preventDefault()
        ref.current?.blur()
      } else if (e.key === 'Escape') {
        setDraft(value)
        e.stopPropagation()
        requestAnimationFrame(() => ref.current?.blur())
      }
    }
  }
  return multiline ? <textarea rows={3} {...props} /> : <input {...props} />
}

/** Track a DOM element's size. */
export function useElementSize<T extends HTMLElement>(): [React.RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize((s) => (Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 ? s : { width, height }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size]
}
