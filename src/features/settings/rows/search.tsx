import { useState } from 'react'
import { SEARCH_ENGINES } from '../../../core/search/engines'
import { searchUrl } from '../../../core/model'
import { Row, Toggle } from '../controls'
import { Select, type Ctx, type Item } from './shared'
import '../../../i18n/lazy'

const CUSTOM_SENTINEL = '__custom__'

function SearchControls({ ctx }: { ctx: Ctx }) {
  const { t, s, patch, onError } = ctx
  const openNewTabDefault = ctx.defaults?.prefs.openSearchInNewTab
  const presets = SEARCH_ENGINES.map(({ template, name }) => ({ value: template, label: name }))
  const isPreset = presets.some(engine => engine.value === s.searchTemplate)
  const [customOpen, setCustomOpen] = useState(!isPreset)
  const showCustom = !isPreset || customOpen || !!ctx.searching
  const selectValue = isPreset && !customOpen ? s.searchTemplate : (!isPreset ? s.searchTemplate : CUSTOM_SENTINEL)
  const options = [
    ...presets,
    { value: !isPreset ? s.searchTemplate : CUSTOM_SENTINEL, label: t('common.custom') },
  ]

  return (
    <div className="sd-section" style={{ gap: 10 }}>
      <Row label={t('settings.searchEngine')} stack>
        <Select
          ctx={ctx}
          wide
          label={t('settings.searchEngine')}
          value={selectValue}
          options={options}
          onChange={value => {
            if (value === CUSTOM_SENTINEL) {
              setCustomOpen(true)
            } else {
              setCustomOpen(false)
              patch({ searchTemplate: value })
            }
          }}
        />
      </Row>
      {showCustom && (
        <Row label={t('settings.searchCustom')} htmlFor="sd-search-template" stack>
          <input
            id="sd-search-template"
            className="sd-input"
            defaultValue={s.searchTemplate}
            key={s.searchTemplate}
            onBlur={event => {
              try {
                searchUrl(event.target.value, 'test')
                if (event.target.value !== s.searchTemplate) patch({ searchTemplate: event.target.value })
              } catch {
                onError({ key: 'error.searchTemplate' })
              }
            }}
            onKeyDown={event => {
              if (event.key === 'Enter') { event.currentTarget.blur(); return }
              if (event.key !== 'Escape') return
              // Escape drops an unsaved edit without committing it and keeps the drawer open; restore before blur so onBlur sees no change.
              if (event.currentTarget.value !== s.searchTemplate) event.stopPropagation()
              event.currentTarget.value = s.searchTemplate
              event.currentTarget.blur()
            }}
          />
        </Row>
      )}
      <Toggle
        label={t('settings.openSearchNewTab')}
        checked={ctx.profile.prefs.openSearchInNewTab}
        changed={openNewTabDefault !== undefined && ctx.profile.prefs.openSearchInNewTab !== openNewTabDefault}
        onReset={openNewTabDefault !== undefined ? () => ctx.change(p => ({ ...p, prefs: { ...p.prefs, openSearchInNewTab: openNewTabDefault } })) : undefined}
        resetLabel={t('settings.resetRow', { label: t('settings.openSearchNewTab') })}
        onChange={openSearchInNewTab => ctx.change(p => ({ ...p, prefs: { ...p.prefs, openSearchInNewTab } }))}
      />
    </div>
  )
}

export function searchItems(ctx: Ctx): Item[] {
  return [
    {
      id: 'search-engine',
      keys: ['settings.searchEngine', 'settings.openSearchNewTab', 'settings.searchCustom', 'common.custom'],
      words: SEARCH_ENGINES.map(engine => engine.name),
      node: <SearchControls ctx={ctx} />,
    },
  ]
}
