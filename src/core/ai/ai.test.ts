import { describe, expect, it } from 'vitest'
import { translate } from '../../i18n'
import { CSS_API_ATTRIBUTES, CSS_API_CLASSES, CSS_API_VARIABLES } from '../css/api'
import { CLASS_NOTES } from '../css/notes'
import { findCssPitfalls } from '../css/pitfalls'
import { portableCss, sanitizeCss } from '../css/sanitize'
import { applyTemplate } from '../layout/profile'
import { areaStyleSchema, parseProfileV2, profileIssues, widgetSchema, type ProfileV2 } from '../schema/profile'
import { analyzeCandidate } from './analyze'
import { aiPackSchema, partsOf, unknownKeys } from './pack'
import { applyPack, exportThemePack } from './apply'
import { EXAMPLES } from './examples'
import { autoFix } from './fix'
import { extractCandidates } from './parse'
import { buildPromptPack, buildRefinePrompt, pageContext, slimSchema } from './prompt'
import { buildErrorFeedback, problemText } from './report'

const asset = `mnt-asset:${'c'.repeat(64)}`
const profile: ProfileV2 = parseProfileV2({
  schemaVersion: 2,
  meta: { id: 'main', name: 'Main', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
  prefs: { language: 'en', openIn: 'new-tab', reduceMotion: 'system', reduceTransparency: 'system' },
  theme: { mode: 'dark', color: { bg: '#102932', surface: '#203942', text: '#eeeae5', accent: '#90d5cd' }, font: { display: 'serif', ui: 'system' }, radius: 14, shadow: 40, glass: 0, density: 'comfortable', scale: 1, iconShape: 'circle', iconSize: 72 },
  background: { type: 'image', dim: 35, image: { asset, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } },
  layout: { contentWidth: 960, align: 'center-center', gap: 24, areas: ['clock search', 'links links'] },
  widgets: [{ id: 'clock', type: 'clock', area: 'clock', order: 0, props: { hour12: false } }],
  bookmarks: { groups: [{ id: 'favorites', name: 'Favorites', collapsed: false, items: [{ id: 'example', name: 'Private Site', url: 'https://secret.example.org/inbox', color: '#90d5cd', icon: 'P', iconMode: 'auto' }] }] },
  search: { engines: [{ id: 'google', name: 'Google', template: 'https://google.com/search?q={query}' }], defaultEngineId: 'google' },
  custom: { css: '', cssEnabled: false, variables: [], values: {} },
})

const fence = (lang: string, body: string) => '```' + lang + '\n' + body + '\n```'
const analyze = (reply: string) => analyzeCandidate(extractCandidates(reply)[0], profile)
const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params)

describe('extractCandidates', () => {
  it('finds fenced blocks inside chatty replies, json first', () => {
    const reply = `Sure!\n\n${fence('css', '.mnt-clock { color: red; }')}\n\nand\n\n${fence('json', '{"kind":"mnt.theme-pack"}')}\nEnjoy`
    expect(extractCandidates(reply).map(c => c.lang)).toEqual(['json', 'css'])
  })

  it('accepts tilde fences, CRLF and an unclosed final fence', () => {
    expect(extractCandidates('~~~json\r\n{"a":1}\r\n~~~')).toHaveLength(1)
    expect(extractCandidates('```json\n{"a":1}')).toHaveLength(1)
  })

  it('falls back to bare JSON and bare CSS', () => {
    expect(extractCandidates('Here: {"kind":"mnt.theme-pack"} done')).toEqual([{ lang: 'json', code: '{"kind":"mnt.theme-pack"}' }])
    expect(extractCandidates('.mnt-clock { color: red; }')[0].lang).toBe('css')
    expect(extractCandidates('no code here')).toEqual([])
  })
})

describe('extractCandidates on long input', () => {
  it('classifies large brace-less or colon-heavy text in linear time', () => {
    const started = performance.now()
    for (const reply of ['a'.repeat(50_000), ' '.repeat(50_000) + 'x', 'a{' + ':'.repeat(50_000), 'x'.repeat(50_000) + '{a:b}']) extractCandidates(reply)
    expect(performance.now() - started).toBeLessThan(500)
    expect(extractCandidates('x'.repeat(50_000) + '{a:b}')).toHaveLength(1)
    expect(extractCandidates('a{' + ':'.repeat(1000))).toHaveLength(0)
  })
})

describe('autoFix', () => {
  it('repairs colours, units and key case and says what it did', () => {
    const { value, fixes } = autoFix({ theme: { color: { bg: '0e1116', text: '#FFF', accent: '#7ee0c3' }, Radius: '12px' } })
    expect(value).toMatchObject({ theme: { color: { bg: '#0e1116', text: '#ffffff' }, radius: 12 } })
    expect(fixes.map(f => f.kind).sort()).toEqual(['color', 'color', 'key', 'number'])
  })
})

describe('inherited keys in packs', () => {
  it('reports constructor and __proto__ as unknown and keeps them ordinary keys', () => {
    const raw = JSON.parse('{"constructor":{"x":1},"__proto__":{"css":"a{}"},"theme":{"toString":1}}')
    expect(unknownKeys(raw).sort()).toEqual(['__proto__', 'constructor', 'theme.toString'])
    const { value } = autoFix(raw)
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype)
    expect((value as { css?: unknown }).css).toBeUndefined()
    expect(Object.keys(value as object).sort()).toEqual(['__proto__', 'constructor', 'theme'])
  })
})

describe('upper-case hex', () => {
  it('is accepted without being reported as a fix', () => {
    const analysis = analyze(fence('json', JSON.stringify({ theme: { color: { bg: '#10141B', text: '#FFFFFF', accent: '#7EE0C3' } } })))
    expect(analysis.problems).toEqual([])
    expect(analysis.fixes).toEqual([])
    expect(analysis.pack?.theme?.color?.bg).toBe('#10141b')
  })
})

describe('analyzeCandidate', () => {
  it('passes every bundled example with no problems and no warnings', () => {
    for (const example of EXAMPLES) {
      const analysis = analyze(fence('json', JSON.stringify(example.pack)))
      expect({ id: example.id, problems: analysis.problems, warnings: analysis.warnings }).toEqual({ id: example.id, problems: [], warnings: [] })
    }
  })

  it('tolerates comments and trailing commas', () => {
    const analysis = analyze(fence('json', '{\n // note\n "kind": "mnt.theme-pack", "theme": { "radius": 8, },\n}'))
    expect(analysis.problems).toEqual([])
    expect(analysis.parts).toEqual({ theme: true, background: false, css: false, layout: false, widgets: false })
  })

  it('locates syntax errors by line and column', () => {
    const analysis = analyze(fence('json', '{\n  "theme": { "radius": }\n}'))
    expect(analysis.problems[0]).toMatchObject({ kind: 'syntax', line: 2 })
  })

  it('reports a faulty reply field by field, then passes once fixed', () => {
    const faulty = fence('json', JSON.stringify({ kind: 'mnt.theme-pack', theme: { mode: 'sepia', radius: 400, color: { bg: 'not-a-colour', text: '#ffffff', accent: '#7ee0c3' } }, background: { type: 'gradient' } }))
    const bad = analyze(faulty)
    expect(bad.pack).toBeUndefined()
    const paths = bad.problems.flatMap(p => (p.kind === 'field' ? [p.path] : []))
    expect(paths).toEqual(expect.arrayContaining(['theme.mode', 'theme.radius', 'theme.color.bg']))
    const feedback = buildErrorFeedback(t, bad.problems)
    expect(feedback).toContain('1. ')
    expect(feedback).toContain('theme.mode')
    expect(feedback).toContain('json code block')

    const fixed = analyze(fence('json', JSON.stringify({ kind: 'mnt.theme-pack', theme: { mode: 'dark', radius: 12, color: { bg: '#10141b', text: '#ffffff', accent: '#7ee0c3' } } })))
    expect(fixed.problems).toEqual([])
    expect(fixed.pack).toBeDefined()
  })

  it('localizes every schema expectation while preserving field paths and values', () => {
    const faulty = fence('json', JSON.stringify({ kind: 'mnt.theme-pack', theme: { mode: 'sepia', radius: 400, color: { bg: 'not-a-colour' } }, background: { type: 'gradient' } }))
    const english = analyzeCandidate(extractCandidates(faulty)[0], profile, 'en')
    const chinese = analyzeCandidate(extractCandidates(faulty)[0], profile, 'zh-CN')
    expect(chinese.problems).toHaveLength(english.problems.length)
    expect(chinese.problems.map(problem => problem.kind === 'field' ? { path: problem.path, value: problem.value } : problem)).toEqual(english.problems.map(problem => problem.kind === 'field' ? { path: problem.path, value: problem.value } : problem))
    const radiusProblem = chinese.problems.find(problem => problem.kind === 'field' && problem.path === 'theme.radius')
    expect(radiusProblem && radiusProblem.kind === 'field' ? radiusProblem.expected : '').toContain('数字')
  })

  it('rejects stylesheets the sanitizer rejects, with a position', () => {
    const analysis = analyze(fence('json', JSON.stringify({ kind: 'mnt.theme-pack', css: '@import url(https://evil.example/x.css);\n.mnt-clock { color: red }' })))
    expect(analysis.problems.some(p => p.kind === 'css')).toBe(true)
    expect(problemText(t, analysis.problems.find(p => p.kind === 'css')!)).toMatch(/line 1/)
  })

  it('rejects an empty pack and uploaded fonts', () => {
    expect(analyze(fence('json', '{"kind":"mnt.theme-pack"}')).problems).toEqual([{ kind: 'empty' }])
    const asset = analyze(fence('json', JSON.stringify({ theme: { font: { display: 'mnt-asset:' + 'a'.repeat(64) } } })))
    expect(asset.problems.length).toBeGreaterThan(0)
  })

  it('warns, without blocking, about contrast, unknown keys, unknown fonts and risky css', () => {
    const analysis = analyze(fence('json', JSON.stringify({
      kind: 'mnt.theme-pack',
      sparkle: true,
      theme: { mode: 'dark', color: { bg: '#222222', text: '#333333', accent: '#444444' }, font: { display: 'Papyrus' } },
      css: '.mnt-clock { animation: spin 1s infinite; color: rgb(1,2,3) !important; }\n.sidebar { margin: 0 }',
    })))
    expect(analysis.problems).toEqual([])
    const kinds = new Set(analysis.warnings.map(w => w.kind))
    for (const kind of ['unknown-key', 'contrast', 'font', 'css-important', 'css-foreign', 'css-animation', 'css-literal-color'] as const) expect(kinds).toContain(kind)
  })
})

describe('display pitfalls', () => {
  const reply = fence('json', JSON.stringify({ kind: 'mnt.theme-pack', css: '.mnt-bookmark-tile { border: 1px solid var(--mnt-border); }\n.mnt-date { letter-spacing: 0.2em; }' }))

  it('warns about CSS that applies but looks wrong, with Chinese tracking only in Chinese', () => {
    const pitfalls = (language: 'en' | 'zh-CN') => analyzeCandidate(extractCandidates(reply)[0], profile, language).warnings.flatMap(w => (w.kind === 'css-pitfall' ? [w.pitfall.kind] : []))
    expect(pitfalls('en')).toEqual(['websites-box'])
    expect(pitfalls('zh-CN')).toEqual(['websites-box', 'cjk-tracking'])
  })

  it('turns pitfalls into feedback for the AI even when nothing blocks applying', () => {
    const analysis = analyzeCandidate(extractCandidates(reply)[0], profile, 'en')
    expect(analysis.problems).toEqual([])
    const feedback = buildErrorFeedback(t, analysis.problems, 'en', analysis.warnings)
    expect(feedback).toContain(t('ai.feedback.adviceIntro'))
    expect(feedback).toContain('1. .mnt-bookmark-tile is the whole websites area')
    expect(feedback).not.toContain('Unknown field')
  })
})

describe('AI pack layout and widget parts', () => {
  it('validates layout grids and widgets against all breakpoint areas', () => {
    const valid = { layout: { areas: ['clock search', 'links links'], columns: ['1fr', '1fr'], gap: 16 }, widgets: [{ id: 'clock', type: 'clock', area: 'clock', order: 0, props: { pad: true } }] }
    expect(aiPackSchema.safeParse(valid).success).toBe(true)
    expect(aiPackSchema.safeParse({ layout: { areas: ['a b', 'b a'] } }).success).toBe(false)
    expect(aiPackSchema.safeParse({ layout: { areas: ['clock search', 'links links'], breakpoints: { narrow: { areas: ['overview'] } } }, widgets: valid.widgets }).success).toBe(false)
    expect(aiPackSchema.safeParse({ widgets: [{ id: 'x', type: 'script', area: 'clock', order: 0, props: {} }] }).success).toBe(false)
  })

  it('tells the AI how to fix a repeated grid row, not only that it is wrong', () => {
    const repeated = ['bookmarks divider overview', 'bookmarks divider overview']
    const top = aiPackSchema.safeParse({ layout: { areas: repeated } }).error?.issues.filter(issue => issue.path.join('.') === 'layout.areas')
    expect(top?.map(issue => issue.message)).toEqual([expect.stringContaining('rows must differ, so keep one row and make it taller in layout.rows')])
    const narrow = aiPackSchema.safeParse({ layout: { areas: ['bookmarks divider overview'], breakpoints: { narrow: { areas: ['bookmarks', 'bookmarks'] } } } }).error?.issues.filter(issue => issue.path.join('.') === 'layout.breakpoints.narrow.areas')
    expect(narrow?.map(issue => issue.message)).toEqual([expect.stringContaining('duplicate area "bookmarks"; rows must differ, so keep one row and make it taller in layout.breakpoints.narrow.rows')])
  })

  it('counts layout and widgets as independently selectable pack parts', () => {
    expect(partsOf({ layout: { areas: ['overview'] }, widgets: [{ id: 'c', type: 'clock', area: 'overview', order: 0, props: {} }] })).toEqual({ theme: false, background: false, css: false, layout: true, widgets: true })
  })
})

describe('theme pack variables', () => {
  it('exports a shareable pack and restores values without profile data', () => {
    const variable = { name: '--glow', label: { en: 'Glow', 'zh-CN': '光' }, type: 'range' as const, min: 0, max: 10, unit: 'px', default: 2 }
    const source = { ...profile, custom: { ...profile.custom, css: '.x { padding: var(--glow) }', variables: [variable], values: { '--glow': 7 } } }
    const json = JSON.stringify(exportThemePack(source))
    expect(json).not.toContain('secret.example.org')
    expect(json).not.toContain('mnt-asset:')
    const pack = aiPackSchema.parse(JSON.parse(json))
    expect(pack.layout).toEqual(profile.layout)
    expect(pack.widgets).toEqual(profile.widgets)
    expect(applyPack(profile, pack).custom.values).toEqual({ '--glow': 7 })
    expect(pack.background?.type).toBe('theme')
  })

  it('exports video wallpaper as a safe theme background without local media references', () => {
    const source: ProfileV2 = { ...profile, background: { type: 'video', dim: 20, video: { asset: `mnt-asset:${'a'.repeat(64)}`, poster: `mnt-asset:${'b'.repeat(64)}`, blur: 0, grayscale: 0 } } }
    const json = JSON.stringify(exportThemePack(source))
    expect(json).not.toContain('mnt-asset:')
    expect(aiPackSchema.parse(JSON.parse(json)).background?.type).toBe('theme')
  })

  it('preserves solid background color when exporting a color-background profile', () => {
    const source: ProfileV2 = { ...profile, background: { type: 'color', color: '#1b2838', dim: 15 } }
    const pack = aiPackSchema.parse(JSON.parse(JSON.stringify(exportThemePack(source))))
    expect(pack.background).toEqual({ type: 'color', color: '#1b2838', dim: 15 })
  })

  it('round-trips portable theme appearance through the workbench pack', () => {
    const source: ProfileV2 = {
      ...profile,
      background: { type: 'gradient', dim: 24, gradient: { angle: 135, stops: ['#123456', '#789abc'] } },
      custom: { ...profile.custom, css: '.mnt-clock { letter-spacing: 0.12em; }', cssEnabled: true },
    }
    const pack = aiPackSchema.parse(JSON.parse(JSON.stringify(exportThemePack(source))))
    const restored = applyPack(source, pack)
    const appearance = ({ theme, background, layout, widgets, custom }: ProfileV2) => ({ theme, background, layout, widgets, css: custom.css, variables: custom.variables, values: custom.values })
    expect(appearance(restored)).toEqual(appearance(source))
    expect(pack).not.toHaveProperty('bookmarks')
  })

  it('retains portable declarations while removing image assets, including in media rules', () => {
    const asset = `mnt-asset:${'a'.repeat(64)}`
    const source = { ...profile, custom: { ...profile.custom, css: `.a{color:red;background:url(${asset})}@media (min-width:1px){.b{color:blue;background:url(data:image/png;base64,AAAA)}.c{background:url(${asset})}}` } }
    const css = exportThemePack(source).css ?? ''
    expect(css).toContain('color:red')
    expect(css).toContain('color:blue')
    expect(css).not.toContain('mnt-asset:')
    expect(css).not.toContain('data:image/')
    expect(css).not.toContain('.c{')
    expect(sanitizeCss(css).ok).toBe(true)
    expect(portableCss(source.custom.css).removed).toBe(3)
    expect(exportThemePack({ ...source, custom: { ...source.custom, css: `.a{background:url(${asset})}` } }).css).toBe('')
  })

  it('preserves ordinary strings while stripping URL string functions and font assets', () => {
    const reference = `mnt-asset:${'a'.repeat(64)}`
    const source = `.a{content:"data:image/ is a prefix";background:image-set("${reference}" 1x);color:red}@font-face{src:url(${reference})}`
    const result = portableCss(source)
    expect(result.removed).toBe(2)
    expect(result.css).toContain('content:"data:image/ is a prefix"')
    expect(result.css).toContain('color:red')
    expect(result.css).not.toContain('@font-face')
    expect(result.css).not.toContain(reference)
    expect(sanitizeCss(result.css ?? '').ok).toBe(true)
  })

  it('never exports personal profile, bookmark, sync, key, location or uploaded asset data', () => {
    const secret = 'private-export-fixture'
    const source = {
      ...profile,
      meta: { ...profile.meta, id: `${secret}-profile-id`, name: `${secret}-profile-name` },
      theme: { ...profile.theme, font: { display: asset, ui: 'system' } },
      background: { ...profile.background, type: 'image' as const, image: { asset, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } },
      widgets: [
        { id: 'clock', type: 'clock' as const, area: 'clock', order: 0, props: { hour12: false } },
        { id: 'weather', type: 'weather' as const, area: 'clock', order: 1, props: { city: secret, latitude: 12.3, longitude: 45.6, unit: 'celsius' as const } },
        { id: 'note', type: 'note' as const, area: 'clock', order: 2, props: { title: secret, content: secret } },
      ],
      custom: { ...profile.custom, css: `.mnt-clock { background-image: url("data:image/png;base64,${secret}"); }` },
      sync: { manifest: secret },
      apiKey: secret,
    } as unknown as ProfileV2
    const exported = exportThemePack(source)
    const json = JSON.stringify(exported)
    expect(exported).not.toHaveProperty('bookmarks')
    expect(exported).not.toHaveProperty('sync')
    expect(exported).not.toHaveProperty('apiKey')
    expect(exported.meta).not.toHaveProperty('id')
    expect(json).not.toContain(secret)
    expect(json).not.toContain('mnt-asset:')
    expect(json).not.toContain('data:image/')
    expect(json).not.toContain('latitude')
    expect(json).not.toContain('longitude')
  })

  it('exports widget presentation without private widget content', () => {
    const source: ProfileV2 = { ...profile, widgets: [
      { id: 'greeting', type: 'greeting', area: 'clock', order: 0, props: { name: 'Private Name', size: 2 } },
      { id: 'text', type: 'text', area: 'links', order: 1, props: { text: 'Private Text', muted: true } },
      { id: 'search', type: 'search', area: 'search', order: 2, props: { engine: 'private-engine', size: 1 } },
    ] }
    const exported = exportThemePack(source)
    const json = JSON.stringify(exported)
    expect(json).not.toContain('Private Name')
    expect(json).not.toContain('Private Text')
    expect(json).not.toContain('private-engine')
    const destination = { ...source, widgets: [ { ...source.widgets[0], order: 5 } ] }
    const restored = applyPack(destination, aiPackSchema.parse(JSON.parse(json)))
    expect(restored.widgets).toHaveLength(3)
    expect(restored.widgets[1].props).not.toHaveProperty('text')
    expect(restored.widgets[0].order).toBe(0)
    expect(profileIssues(restored)).toEqual([])
    expect(restored.widgets[0].props).toMatchObject({ name: 'Private Name', size: 2 })
  })

  it('reimports an exported named theme while retaining changed values', () => {
    const variable = { name: '--glow', label: { en: 'Glow', 'zh-CN': '光' }, type: 'range' as const, min: 0, max: 10, unit: 'px', default: 2 }
    const source = { ...profile, custom: { ...profile.custom, sourcePack: { name: 'Aurora', importedAt: '2026-01-01T00:00:00Z' }, variables: [variable], values: { '--glow': 7 } } }
    const pack = aiPackSchema.parse(JSON.parse(JSON.stringify(exportThemePack(source))))
    expect(pack.meta?.name).toBe('Aurora')
    expect(applyPack({ ...source, custom: { ...source.custom, css: 'old', values: { '--glow': 9 } } }, pack).custom).toMatchObject({ css: '', values: { '--glow': 9 } })
  })

  it('applies authored widget content to an existing matching widget', () => {
    const source: ProfileV2 = { ...profile, widgets: [{ id: 'text', type: 'text', area: 'clock', order: 0, props: { text: 'old' } }] }
    const result = applyPack(source, { widgets: [{ id: 'text', type: 'text', area: 'clock', order: 0, props: { text: 'authored' } }] })
    expect(result.widgets[0].props).toMatchObject({ text: 'authored' })
  })

  it('rejects duplicate and reserved variable names', () => {
    const variable = { name: '--mnt-radius', label: { en: 'Radius', 'zh-CN': '圆角' }, type: 'toggle', default: 1 }
    expect(aiPackSchema.safeParse({ variables: [variable] }).success).toBe(false)
    expect(aiPackSchema.safeParse({ variables: [{ ...variable, name: '--custom' }, { ...variable, name: '--custom' }] }).success).toBe(false)
  })

  it('preserves compatible values on reimport and removes obsolete values', () => {
    const variable = { name: '--glow', label: { en: 'Glow', 'zh-CN': '光' }, type: 'range' as const, min: 0, max: 10, unit: 'px', default: 2 }
    const pack = aiPackSchema.parse({ meta: { name: 'Aurora' }, css: '.x { padding: var(--glow) }', variables: [variable] })
    const existing = { ...profile, custom: { ...profile.custom, sourcePack: { name: 'Aurora', importedAt: '2026-01-01T00:00:00Z' }, variables: [variable], values: { '--glow': 7, '--old': 1 } } }
    expect(applyPack(existing, pack).custom.values).toEqual({ '--glow': 7 })
    expect(applyPack(existing, aiPackSchema.parse({ meta: { name: 'Other' }, variables: [variable] })).custom.values).toEqual({ '--glow': 2 })
    expect(applyPack(existing, aiPackSchema.parse({ meta: { name: 'Aurora' }, variables: [{ ...variable, max: 5 }] })).custom.values).toEqual({ '--glow': 2 })
  })
})

describe('applyPack', () => {
  const pack = analyze(fence('json', JSON.stringify(EXAMPLES[1].pack))).pack!

  it('merges theme, background and css, keeping bookmarks and the wallpaper asset', () => {
    const next = applyPack(profile, pack, undefined, '2026-02-02T00:00:00Z')
    expect(profileIssues(next)).toEqual([])
    expect(next.theme.color.accent).toBe('#7ee0c3')
    expect(next.theme.font.display).toBe('barlow-condensed')
    expect(next.background.type).toBe('gradient')
    expect(next.custom).toMatchObject({ cssEnabled: true, sourcePack: { name: 'Midnight terminal' } })
    expect(next.bookmarks).toBe(profile.bookmarks)
    expect(next.widgets).toBe(profile.widgets)
    expect(next.meta.updatedAt).toBe('2026-02-02T00:00:00Z')
  })

  it('applies selected layout and widget fields while preserving omitted widget props', () => {
    const pack = { layout: { areas: ['clock search', 'links links'], gap: 10 }, widgets: [{ id: 'clock', type: 'clock' as const, area: 'clock', order: 0, props: { hour12: true } }] }
    const next = applyPack(profile, pack)
    expect(next.layout).toMatchObject({ areas: ['clock search', 'links links'], gap: 10 })
    expect(next.widgets[0]).toMatchObject({ id: 'clock', props: { hour12: true } })
    expect(next.widgets).toHaveLength(profile.widgets.length)
  })

  it('retains unmatched widgets in a valid area when importing a different layout', () => {
    const source = applyTemplate(profile, 'icon-split')
    const destination = applyTemplate(profile, 'banner')
    const pack = aiPackSchema.parse(exportThemePack(source))
    const result = applyPack(destination, pack, ['layout', 'widgets'])
    const toolbar = result.widgets.find(widget => widget.id === 'layout-banner-toolbar')
    expect(toolbar).toMatchObject({ type: 'toolbar', area: 'overview' })
    expect(profileIssues(result)).toEqual([])
  })

  it('applies only the chosen parts, and nothing when none apply', () => {
    const cssOnly = applyPack(profile, pack, ['css'])
    expect(cssOnly.theme).toBe(profile.theme)
    expect(cssOnly.background).toBe(profile.background)
    expect(cssOnly.custom.css).toContain('.mnt-clock')
    expect(applyPack(profile, pack, [])).toBe(profile)
  })

  it('fills the surface a pack leaves out', () => {
    const light = analyze(fence('json', JSON.stringify({ theme: { colorLight: { bg: '#f3ecdf', text: '#2f2a24', accent: '#9a4a28' } } }))).pack!
    expect(applyPack(profile, light).theme.colorLight?.surface).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('applyPack palettes', () => {
  const light = { bg: '#f3ecdf', text: '#2f2a24', accent: '#9a4a28' }
  const dark = { bg: '#0e1116', text: '#e6edf3', accent: '#7ee0c3' }
  const withLight = { ...profile, theme: { ...profile.theme, mode: 'system' as const, colorLight: { ...light, surface: '#ffffff' } } }

  it('switches to light when a pack only brings a light palette', () => {
    const next = applyPack(profile, { kind: 'mnt.theme-pack', packVersion: 2, theme: { colorLight: light } })
    expect(next.theme.mode).toBe('light')
    expect(next.theme.colorLight?.bg).toBe(light.bg)
  })

  it('lets a dark-only palette show in light mode instead of keeping the old light palette', () => {
    const next = applyPack(withLight, { kind: 'mnt.theme-pack', packVersion: 2, theme: { color: dark } })
    expect(next.theme.color.bg).toBe(dark.bg)
    expect(next.theme.colorLight).toBeUndefined()
    expect(next.theme.mode).toBe('system')
  })

  it('keeps the light palette when a pack does not recolour', () => {
    const next = applyPack(withLight, { kind: 'mnt.theme-pack', packVersion: 2, theme: { radius: 4 } })
    expect(next.theme.colorLight?.bg).toBe(light.bg)
  })
})

describe('buildPromptPack', () => {
  for (const language of ['zh-CN', 'en'] as const) {
    it(`names the whole CSS API, the schema and both examples (${language})`, () => {
      const prompt = buildPromptPack({ language, request: 'warm and quiet' })
      for (const name of CSS_API_CLASSES) expect(prompt).toContain(`.${name}`)
      for (const name of [...CSS_API_ATTRIBUTES, ...CSS_API_VARIABLES]) expect(prompt).toContain(name)
      for (const example of EXAMPLES) expect(prompt).toContain(example.pack.meta!.name)
      expect(prompt).toContain('mnt.theme-pack')
      expect(prompt).toContain('warm and quiet')
      expect(prompt).toContain('prefers-reduced-motion')
    })
  }

  it('says what each class really is and lists the common mistakes', () => {
    const english = buildPromptPack({ language: 'en' })
    expect(english).toContain(CLASS_NOTES['mnt-search-input'].en)
    expect(english).toContain(CLASS_NOTES['mnt-bookmark-tile'].en)
    const chinese = buildPromptPack({ language: 'zh-CN' })
    expect(chinese).toContain(CLASS_NOTES['mnt-group-title'].zh)
    for (const example of EXAMPLES) {
      if (example.pack.css) expect(findCssPitfalls(example.pack.css, { cjk: true })).toEqual([])
    }
  })

  it('never leaks bookmarks, URLs or wallpaper assets from the current profile', () => {
    const prompt = buildPromptPack({ language: 'en', current: profile })
    expect(prompt).not.toContain('secret.example.org')
    expect(prompt).not.toContain('Private Site')
    expect(prompt).not.toContain('mnt-asset:')
    expect(prompt).toContain('"accent": "#90d5cd"')
  })

  it('describes the page around the theme without names, addresses or wallpaper', () => {
    const prompt = buildPromptPack({ language: 'en', page: profile, scheme: 'light' })
    expect(prompt).toContain("The user's page as it is now")
    expect(prompt).toContain('currently showing dark')
    expect(prompt).toContain('image wallpaper')
    expect(prompt).toContain('`clock` → clock')
    for (const secret of ['secret.example.org', 'Private Site', 'mnt-asset:', 'Favorites']) expect(prompt).not.toContain(secret)
    expect(pageContext({ ...profile, theme: { ...profile.theme, mode: 'system' } }, 'zh-CN', 'light')).toContain('现在显示的是浅色')
  })

  it('asks for a change to an existing pack, briefly in the same chat or in full for a fresh request', () => {
    const pack = EXAMPLES[0].pack
    const short = buildRefinePrompt({ language: 'en', pack, change: 'a little darker' })
    expect(short).toContain('a little darker')
    expect(short).toContain(pack.meta!.name!)
    expect(short).not.toContain('Field reference')
    const full = buildRefinePrompt({ language: 'en', pack, change: 'a little darker', full: true, page: profile })
    expect(full).toContain('Field reference')
    expect(full.indexOf('Field reference')).toBeLessThan(full.indexOf('a little darker'))
  })

  it('documents every widget type, prop and option, and every area style, in the slim schema', () => {
    // A widget or option added to the schema but not to the prompt is one the AI cannot use (the evals found four).
    const lines = slimSchema().split('\n')
    const after = (marker: string) => {
      const line = lines.find(text => text.includes(marker))
      expect(line, marker).toBeDefined()
      return line!.slice(line!.indexOf(marker) + marker.length)
    }
    const hasWord = (text: string, word: string) => new RegExp(`(^|[^\\w-])${word}([^\\w-]|$)`).test(text)
    type Node = { _zod: { def: { type: string; innerType?: Node; element?: Node; entries?: Record<string, string>; options?: readonly Node[]; shape?: Record<string, Node> } } }
    /** Enum values and nested object keys a field accepts, through optional, array, union and object wrappers. */
    const accepted = (node: Node): { values: string[]; keys: string[] } => {
      const merge = (parts: { values: string[]; keys: string[] }[]) => ({ values: parts.flatMap(part => part.values), keys: parts.flatMap(part => part.keys) })
      const def = node._zod.def
      switch (def.type) {
        case 'optional': return accepted(def.innerType!)
        case 'array': return accepted(def.element!)
        case 'enum': return { values: Object.values(def.entries!).map(String), keys: [] }
        case 'union': return merge(def.options!.map(accepted))
        case 'object': return merge([{ values: [], keys: Object.keys(def.shape!) }, ...Object.values(def.shape!).map(accepted)])
        default: return { values: [], keys: [] }
      }
    }
    const every = after('// every widget:')
    for (const option of widgetSchema._zod.def.options) {
      const type = option.shape.type._zod.def.values[0]
      const line = after(`//   ${type}:`)
      for (const [key, prop] of Object.entries(option.shape.props.shape)) {
        // size and align are shared by every widget and documented once, on the "every widget" line.
        const where = key === 'size' || key === 'align' ? every : line
        expect(hasWord(where, key), `${type}.${key}`).toBe(true)
        const { values, keys } = accepted(prop as unknown as Node)
        for (const value of values) expect(where, `${type}.${key}=${value}`).toContain(`"${value}"`)
        for (const nested of keys) expect(hasWord(where, nested), `${type}.${key}.${nested}`).toBe(true)
      }
    }
    const areaStyles = after('// areaStyles:')
    const alignments = after('// layout.align and areaStyles.<area>.align:')
    for (const [key, prop] of Object.entries(areaStyleSchema.shape)) {
      expect(areaStyles, `areaStyles.${key}`).toContain(`"${key}"`)
      const { values, keys } = accepted(prop as unknown as Node)
      for (const value of values) {
        if (key === 'align') expect(hasWord(alignments, value), `areaStyles.align=${value}`).toBe(true)
        else expect(areaStyles, `areaStyles.${key}=${value}`).toContain(`"${value}"`)
      }
      for (const nested of keys) expect(areaStyles, `areaStyles.${key}.${nested}`).toContain(`"${nested}"`)
    }
  })

  it('keeps the slim schema in step with the real schema keys', () => {
    const slim = slimSchema()
    for (const key of ['kind', 'packVersion', 'meta', 'theme', 'colorLight', 'font', 'radius', 'shadow', 'glass', 'density', 'scale', 'iconShape', 'iconSize', 'background', 'gradient', 'dim', 'css']) expect(slim).toContain(`"${key}"`)
  })
})
