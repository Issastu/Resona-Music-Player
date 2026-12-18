import { useMemo, useState, type ReactNode } from 'react'
import { evaluateSmart, OPERATORS_BY_KIND, OPERATOR_LABELS, SMART_FIELDS, SMART_TEMPLATES } from '@shared/smart'
import type { PlaylistSummary, SmartField, SmartOperator, SmartRule, SmartRules, SortField } from '@shared/types'
import { Dialog } from '../components/overlays'
import { IconButton, Segmented, Select } from '../components/ui'
import { Icon } from '../components/Icon'
import { invoke } from '../lib/api'
import { formatDuration } from '../lib/format'
import { useLibrary } from '../state/library'
import { errorMessage, navigate, toast } from '../state/ui'
import { t, locale } from '../i18n'

const SORT_OPTIONS: { value: SortField; label: string }[] = [
  { value: 'title', label: 'Title' },
  { value: 'artist', label: 'Artist' },
  { value: 'album', label: 'Album' },
  { value: 'year', label: 'Year' },
  { value: 'duration', label: 'Duration' },
  { value: 'addedAt', label: 'Date added' },
  { value: 'playCount', label: 'Play count' },
  { value: 'lastPlayedAt', label: 'Last played' },
  { value: 'listenedMs', label: 'Time listened' },
  { value: 'random', label: 'Random' }
]

const DEFAULT_RULES: SmartRules = { match: 'all', rules: [{ field: 'artist', op: 'contains', value: '' }], limit: null, sort: { field: 'artist', dir: 'asc' } }

function defaultRuleFor(field: SmartField): SmartRule {
  const kind = SMART_FIELDS[field].kind
  return { field, op: OPERATORS_BY_KIND[kind][0], value: kind === 'text' ? '' : kind === 'number' ? 0 : undefined }
}

function RuleRow({ rule, onChange, onRemove, canRemove }: { rule: SmartRule; onChange: (r: SmartRule) => void; onRemove: () => void; canRemove: boolean }): ReactNode {
  const def = SMART_FIELDS[rule.field]
  const ops = OPERATORS_BY_KIND[def.kind]
  return (
    <div className="rule-row">
      <Select<SmartField>
        value={rule.field}
        onChange={(f) => onChange(defaultRuleFor(f))}
        options={(Object.keys(SMART_FIELDS) as SmartField[]).map((f) => ({ value: f, label: t(SMART_FIELDS[f].label) }))}
        style={{ width: 150 }}
      />
      <Select<SmartOperator>
        value={rule.op}
        onChange={(op) => onChange({ ...rule, op })}
        options={ops.map((op) => ({ value: op, label: t(OPERATOR_LABELS[op]) }))}
        style={{ width: 150 }}
      />
      {def.kind === 'text' && (
        <input className="input" style={{ flex: 1 }} value={String(rule.value ?? '')} onChange={(e) => onChange({ ...rule, value: e.target.value })} />
      )}
      {def.kind === 'number' && (
        <div className="row" style={{ flex: 1, gap: 6 }}>
          <input
            className="input num"
            style={{ width: 80 }}
            inputMode="decimal"
            value={String(rule.value ?? '')}
            onChange={(e) => onChange({ ...rule, value: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })}
          />
          {rule.op === 'between' && (
            <>
              <span className="faint">{t('and')}</span>
              <input
                className="input num"
                style={{ width: 80 }}
                inputMode="decimal"
                value={String(rule.value2 ?? '')}
                onChange={(e) => onChange({ ...rule, value2: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })}
              />
            </>
          )}
          {def.unit && <span className="faint">{t(def.unit)}</span>}
        </div>
      )}
      {def.kind === 'bool' && <span style={{ flex: 1 }} />}
      <IconButton icon="close" label={t('Remove rule')} size="sm" disabled={!canRemove} onClick={onRemove} />
    </div>
  )
}

export function SmartPlaylistDialog({ playlist, onClose }: { playlist: PlaylistSummary | null; onClose: () => void }): ReactNode {
  const byId = useLibrary((s) => s.byId)
  const [name, setName] = useState(playlist?.name ?? t('Smart playlist'))
  const [rules, setRules] = useState<SmartRules>(playlist?.rules ?? DEFAULT_RULES)
  const preview = useMemo(() => evaluateSmart([...byId.values()], rules), [byId, rules])
  const previewDuration = preview.reduce((a, x) => a + x.durationMs, 0)

  const updateRule = (i: number, r: SmartRule) => setRules((s) => ({ ...s, rules: s.rules.map((x, j) => (j === i ? r : x)) }))

  const save = async () => {
    if (!name.trim()) return
    try {
      if (playlist) {
        await invoke('playlists.update', playlist.id, { name: name.trim(), rules })
      } else {
        const p = await invoke('playlists.create', { name: name.trim(), kind: 'smart', rules })
        navigate({ view: 'playlist', id: p.id })
      }
      onClose()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    <Dialog
      title={playlist ? t('Edit smart playlist') : t('New smart playlist')}
      icon="smart"
      size="xwide"
      onClose={onClose}
      footer={
        <>
          <span className="field-hint" style={{ marginRight: 'auto' }}>
            {t('{n} tracks match · {d}', { n: preview.length.toLocaleString(locale()), d: formatDuration(previewDuration) })}
          </span>
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={() => void save()}>
            {playlist ? t('Save') : t('Create')}
          </button>
        </>
      }
    >
      <div className="row" style={{ gap: 12, alignItems: 'flex-end' }}>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="smart-name">{t('Name')}</label>
          <input id="smart-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {!playlist && (
          <div className="field">
            <label>{t('Start from')}</label>
            <Select<string>
              value=""
              onChange={(id) => {
                const tpl = SMART_TEMPLATES.find((x) => x.id === id)
                if (!tpl) return
                setRules(structuredClone(tpl.rules))
                setName(t(tpl.name))
              }}
              options={[{ value: '', label: t('Choose a template…') }, ...SMART_TEMPLATES.map((x) => ({ value: x.id, label: t(x.name) }))]}
              style={{ width: 200 }}
            />
          </div>
        )}
      </div>

      <div className="row" style={{ gap: 8 }}>
        <span>{t('Include tracks that match')}</span>
        <Segmented
          value={rules.match}
          onChange={(match) => setRules((s) => ({ ...s, match }))}
          options={[
            { value: 'all', label: t('all rules') },
            { value: 'any', label: t('any rule') }
          ]}
        />
      </div>

      <div className="rules">
        {rules.rules.map((r, i) => (
          <RuleRow
            key={i}
            rule={r}
            canRemove={rules.rules.length > 1}
            onChange={(nr) => updateRule(i, nr)}
            onRemove={() => setRules((s) => ({ ...s, rules: s.rules.filter((_, j) => j !== i) }))}
          />
        ))}
        <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setRules((s) => ({ ...s, rules: [...s.rules, defaultRuleFor('genre')] }))}>
          <Icon name="plus" size={13} /> {t('Add rule')}
        </button>
      </div>

      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <span>{t('Order by')}</span>
        <Select<SortField>
          value={rules.sort.field}
          onChange={(field) => setRules((s) => ({ ...s, sort: { ...s.sort, field } }))}
          options={SORT_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
          style={{ width: 150 }}
        />
        {rules.sort.field !== 'random' && (
          <Segmented
            value={rules.sort.dir}
            onChange={(dir) => setRules((s) => ({ ...s, sort: { ...s.sort, dir } }))}
            options={[
              { value: 'asc', label: t('Ascending') },
              { value: 'desc', label: t('Descending') }
            ]}
          />
        )}
        <span className="spacer" />
        <label className="row" style={{ gap: 6 }}>
          <input
            type="checkbox"
            checked={rules.limit !== null}
            onChange={(e) => setRules((s) => ({ ...s, limit: e.target.checked ? 50 : null }))}
          />
          {t('Limit to')}
        </label>
        <input
          className="input num"
          style={{ width: 70 }}
          disabled={rules.limit === null}
          value={rules.limit ?? ''}
          onChange={(e) => setRules((s) => ({ ...s, limit: Math.max(1, Number.parseInt(e.target.value.replace(/\D/g, ''), 10) || 1) }))}
        />
        <span className="faint">{t('tracks')}</span>
      </div>
    </Dialog>
  )
}
