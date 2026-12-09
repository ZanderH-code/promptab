import type { ProfileV2 } from '../../../core/schema/profile'
import { DraftText } from '../../../ui/DraftText'
import { Row, Toggle } from '../controls'
import { Select, touch, type Ctx, type Item } from './shared'
import '../../../i18n/lazy'

export function aboutItems(ctx: Ctx): Item[] {
  const { t, profile, change } = ctx
  return [
    {
      id: 'about-card',
      keys: ['settings.language', 'settings.languageSystem', 'settings.pageTitle', 'settings.hint.pageTitle', 'settings.keyboardShortcuts', 'settings.about', 'settings.aboutText', 'settings.intro', 'settings.privacy'],
      words: ['简体中文', 'English', 'language', '语言', 'tab', 'title', '标签页', '标题'],
      node: (
        <section className="wb-card" data-anchor="about" aria-label={t('wb.section.aboutTitle')}>
          <h3 className="wb-card-title">{t('wb.section.aboutTitle')}</h3>
          <Row label={t('settings.language')}>
            <Select
              ctx={ctx}
              label={t('settings.language')}
              value={profile.prefs.language}
              onChange={value => change(p => touch({ ...p, prefs: { ...p.prefs, language: value as ProfileV2['prefs']['language'] } }))}
              options={[{ value: 'system', label: t('settings.languageSystem') }, { value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }]}
            />
          </Row>
          <Row
            label={t('settings.pageTitle')}
            hint={t('settings.hint.pageTitle')}
            changed={!!profile.prefs.pageTitle}
            onReset={() => change(p => { const { pageTitle: _removed, ...prefs } = p.prefs; return touch({ ...p, prefs }) })}
            resetLabel={t('settings.resetRow', { label: t('settings.pageTitle') })}
          >
            <DraftText
              className="sd-input"
              maxLength={80}
              value={profile.prefs.pageTitle ?? ''}
              placeholder={t('app.title')}
              aria-label={t('settings.pageTitle')}
              onCommit={title => { change(p => { const { pageTitle: _removed, ...prefs } = p.prefs; return touch({ ...p, prefs: title ? { ...prefs, pageTitle: title } : prefs }) }) }}
            />
          </Row>
          <Toggle
            label={t('settings.keyboardShortcuts')}
            checked={profile.prefs.keyboardShortcuts}
            onChange={keyboardShortcuts => change(p => touch({ ...p, prefs: { ...p.prefs, keyboardShortcuts } }))}
          />
          <div className="sd-note" style={{ borderTop: '1px solid var(--wb-border)', paddingTop: 10 }}>
            <p>{t('settings.aboutText')}</p>
            <p>{t('settings.intro')}</p>
            <p><a href="https://zanderh-code.github.io/promptab/privacy/" target="_blank" rel="noopener noreferrer">{t('settings.privacy')}</a></p>
          </div>
        </section>
      ),
    },
  ]
}
