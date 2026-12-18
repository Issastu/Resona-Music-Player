/** Window title bar: history navigation, global search and the native caption-button overlay space. */
import { useEffect, useRef, type ReactNode } from 'react'
import { useUi } from '../state/ui'
import { t } from '../i18n'
import { Icon } from './Icon'
import { IconButton } from './ui'

export const SEARCH_INPUT_ID = 'global-search'

export function focusSearch(): void {
  const el = document.getElementById(SEARCH_INPUT_ID) as HTMLInputElement | null
  el?.focus()
  el?.select()
}

export function TitleBar(): ReactNode {
  const canBack = useUi((s) => s.back.length > 0)
  const canForward = useUi((s) => s.forward.length > 0)
  const route = useUi((s) => s.route)
  const query = useUi((s) => s.searchQuery)
  const inputRef = useRef<HTMLInputElement>(null)
  const timer = useRef<number | null>(null)

  // Leaving the search view (back, sidebar, …) clears the box.
  useEffect(() => {
    if (route.view !== 'search' && document.activeElement !== inputRef.current) useUi.getState().setSearchQuery('')
  }, [route])

  const apply = (q: string) => {
    const ui = useUi.getState()
    const trimmed = q.trim()
    if (!trimmed) {
      if (ui.route.view === 'search') ui.goBack()
      return
    }
    // Refine an open search in place instead of piling every keystroke onto the back stack.
    if (ui.route.view === 'search') useUi.setState({ route: { view: 'search', q: trimmed } })
    else ui.navigate({ view: 'search', q: trimmed })
  }

  const onChange = (q: string) => {
    useUi.getState().setSearchQuery(q)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => apply(q), 120)
  }

  return (
    <header className="titlebar drag-region">
      <div className="tb-nav no-drag">
        <IconButton icon="chevron-left" label={t('Back')} disabled={!canBack} onClick={() => useUi.getState().goBack()} tipPos="below" />
        <IconButton icon="chevron-right" label={t('Forward')} disabled={!canForward} onClick={() => useUi.getState().goForward()} tipPos="below" />
      </div>
      <div className="tb-search no-drag">
        <Icon name="search" size={14} />
        <input
          id={SEARCH_INPUT_ID}
          ref={inputRef}
          type="search"
          spellCheck={false}
          autoComplete="off"
          placeholder={t('Search songs, artists, albums, playlists')}
          value={query}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              onChange('')
              inputRef.current?.blur()
            } else if (e.key === 'Enter') {
              if (timer.current !== null) window.clearTimeout(timer.current)
              apply(query)
            }
          }}
        />
        {query ? (
          <button type="button" className="tb-clear" aria-label={t('Clear search')} onClick={() => onChange('')}>
            <Icon name="close" size={12} />
          </button>
        ) : (
          <span className="kbd tb-kbd">Ctrl F</span>
        )}
      </div>
      <div className="tb-caption-space" />
    </header>
  )
}
