/** Context menus, dialogs, toasts and their imperative helpers. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useUi, type MenuItem } from '../state/ui'
import { t } from '../i18n'
import { Icon, type IconName } from './Icon'

/* ───────────────────────── context menu ───────────────────────── */

function MenuList({
  items,
  x,
  y,
  onClose,
  level
}: {
  items: MenuItem[]
  x: number
  y: number
  onClose: () => void
  level: number
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const [focus, setFocus] = useState(-1)
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    let left = x
    let top = y
    if (left + r.width > window.innerWidth - 6) left = level > 0 ? x - r.width - 200 : window.innerWidth - r.width - 6
    if (top + r.height > window.innerHeight - 6) top = Math.max(6, window.innerHeight - r.height - 6)
    setPos({ left: Math.max(6, left), top })
  }, [x, y, level])

  useEffect(() => {
    if (level > 0) return
    const onKey = (e: KeyboardEvent) => {
      const selectable = items.map((it, i) => (!it.separator && !it.disabled && it.label ? i : -1)).filter((i) => i >= 0)
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const cur = selectable.indexOf(focus)
        const next = e.key === 'ArrowDown' ? (cur + 1) % selectable.length : (cur - 1 + selectable.length) % selectable.length
        setFocus(selectable[next] ?? -1)
      } else if (e.key === 'Enter' && focus >= 0) {
        e.preventDefault()
        const it = items[focus]
        if (it.submenu) return
        onClose()
        it.onSelect?.()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [items, focus, onClose, level])

  return (
    <div ref={ref} className="menu" role="menu" style={{ left: pos.left, top: pos.top }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => {
        if (it.separator) return <div key={i} className="menu-sep" />
        if (!it.label) return null
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={`menu-item ${it.danger ? 'danger' : ''} ${focus === i ? 'focused' : ''}`}
            disabled={it.disabled}
            onMouseEnter={(e) => {
              setFocus(i)
              if (it.submenu) {
                const r = e.currentTarget.getBoundingClientRect()
                setSub({ index: i, x: r.right + 2, y: r.top - 4 })
              } else setSub(null)
            }}
            onClick={(e) => {
              if (it.submenu) {
                const r = e.currentTarget.getBoundingClientRect()
                setSub({ index: i, x: r.right + 2, y: r.top - 4 })
                return
              }
              onClose()
              it.onSelect?.()
            }}
          >
            <span className="menu-icon">
              {it.checked ? <Icon name="check" size={14} /> : it.icon ? <Icon name={it.icon as IconName} size={14} /> : null}
            </span>
            <span className="menu-label">{it.label}</span>
            {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
            {it.submenu && <Icon name="chevron-right" size={12} />}
          </button>
        )
      })}
      {sub && items[sub.index]?.submenu && (
        <MenuList items={items[sub.index].submenu!} x={sub.x} y={sub.y} onClose={onClose} level={level + 1} />
      )}
    </div>
  )
}

export function ContextMenuHost(): ReactNode {
  const menu = useUi((s) => s.menu)
  const close = useUi((s) => s.closeMenu)
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.menu')) close()
    }
    const onBlur = () => close()
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('blur', onBlur)
    window.addEventListener('resize', onBlur)
    window.addEventListener('wheel', onDown as unknown as EventListener, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('resize', onBlur)
      window.removeEventListener('wheel', onDown as unknown as EventListener, true)
    }
  }, [menu, close])
  if (!menu) return null
  return <MenuList key={`${menu.x},${menu.y}`} items={menu.items} x={menu.x} y={menu.y} onClose={close} level={0} />
}

/** Open a context menu at the pointer (or below an element for keyboard / button invocations). */
export function showMenu(e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void; currentTarget?: EventTarget | null }, items: MenuItem[]): void {
  e.preventDefault?.()
  e.stopPropagation?.()
  let x = e.clientX
  let y = e.clientY
  const el = e.currentTarget as HTMLElement | null
  if ((x === 0 && y === 0) || !Number.isFinite(x)) {
    const r = el?.getBoundingClientRect()
    if (r) {
      x = r.left
      y = r.bottom + 4
    }
  }
  useUi.getState().openMenu(x, y, items)
}

/** Open a menu anchored under a button. */
export function showMenuBelow(el: HTMLElement, items: MenuItem[], align: 'left' | 'right' = 'left'): void {
  const r = el.getBoundingClientRect()
  useUi.getState().openMenu(align === 'left' ? r.left : r.right - 220, r.bottom + 4, items)
}

/* ───────────────────────── dialogs ───────────────────────── */

export function DialogHost(): ReactNode {
  const dialogs = useUi((s) => s.dialogs)
  const closeDialog = useUi((s) => s.closeDialog)
  return (
    <>
      {dialogs.map((d) => (
        <DialogFrame key={d.id} onClose={() => closeDialog(d.id)}>
          {d.render(() => closeDialog(d.id))}
        </DialogFrame>
      ))}
    </>
  )
}

function DialogFrame({ children, onClose }: { children: ReactNode; onClose: () => void }): ReactNode {
  const downOnScrim = useRef(false)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    return () => prev?.focus?.()
  }, [])
  return (
    <div
      className="scrim"
      onPointerDown={(e) => (downOnScrim.current = e.target === e.currentTarget)}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnScrim.current) onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      {children}
    </div>
  )
}

export function Dialog({
  title,
  children,
  footer,
  onClose,
  size,
  icon
}: {
  title: string
  children: ReactNode
  footer?: ReactNode
  onClose: () => void
  size?: 'wide' | 'xwide'
  icon?: IconName
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const first = el.querySelector<HTMLElement>('[autofocus], input, textarea, select, .btn-primary, button')
    first?.focus()
  }, [])
  return (
    <div ref={ref} className={`dialog ${size ?? ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <div className="dialog-head">
        {icon && <Icon name={icon} size={16} style={{ color: 'var(--text-2)' }} />}
        <h2>{title}</h2>
        <button type="button" className="icon-btn sm" aria-label={t('Close')} onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
      {footer && <div className="dialog-foot">{footer}</div>}
    </div>
  )
}

export function openDialog(render: (close: () => void) => ReactNode): void {
  useUi.getState().openDialog(render)
}

export function confirmDialog(opts: {
  title: string
  message: ReactNode
  confirmLabel?: string
  danger?: boolean
  cancelLabel?: string
}): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const done = (v: boolean, close: () => void) => {
      if (settled) return
      settled = true
      close()
      resolve(v)
    }
    openDialog((close) => (
      <Dialog
        title={opts.title}
        onClose={() => done(false, close)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => done(false, close)}>
              {opts.cancelLabel ?? t('Cancel')}
            </button>
            <button
              type="button"
              className={`btn ${opts.danger ? 'btn-danger-solid' : 'btn-primary'}`}
              autoFocus
              onClick={() => done(true, close)}
            >
              {opts.confirmLabel ?? t('OK')}
            </button>
          </>
        }
      >
        {typeof opts.message === 'string' ? <p>{opts.message}</p> : opts.message}
      </Dialog>
    ))
  })
}

function PromptBody({
  label,
  initial,
  placeholder,
  onSubmit
}: {
  label?: string
  initial: string
  placeholder?: string
  onSubmit: (v: string) => void
}): ReactNode {
  const [value, setValue] = useState(initial)
  return (
    <form
      id="prompt-form"
      className="field"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) onSubmit(value.trim())
      }}
    >
      {label && <label htmlFor="prompt-input">{label}</label>}
      <input
        id="prompt-input"
        className="input"
        autoFocus
        value={value}
        placeholder={placeholder}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setValue(e.target.value)}
      />
    </form>
  )
}

export function promptDialog(opts: {
  title: string
  label?: string
  initial?: string
  placeholder?: string
  confirmLabel?: string
}): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false
    const done = (v: string | null, close: () => void) => {
      if (settled) return
      settled = true
      close()
      resolve(v)
    }
    openDialog((close) => (
      <Dialog
        title={opts.title}
        onClose={() => done(null, close)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => done(null, close)}>
              {t('Cancel')}
            </button>
            <button type="submit" form="prompt-form" className="btn btn-primary">
              {opts.confirmLabel ?? t('OK')}
            </button>
          </>
        }
      >
        <PromptBody label={opts.label} initial={opts.initial ?? ''} placeholder={opts.placeholder} onSubmit={(v) => done(v, close)} />
      </Dialog>
    ))
  })
}

/* ───────────────────────── toasts ───────────────────────── */

export function ToastHost(): ReactNode {
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismissToast)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((tt) => (
        <div key={tt.id} className={`toast ${tt.kind}`}>
          <span className="toast-dot" />
          <span className="toast-msg">{tt.message}</span>
          {tt.action && (
            <button
              type="button"
              className="btn btn-sm btn-ghost accent"
              onClick={() => {
                tt.action?.run()
                dismiss(tt.id)
              }}
            >
              {tt.action.label}
            </button>
          )}
          <button type="button" className="icon-btn sm" aria-label={t('Dismiss')} onClick={() => dismiss(tt.id)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </div>
  )
}
