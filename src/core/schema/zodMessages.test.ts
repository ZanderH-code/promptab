import { describe, expect, it } from 'vitest'
import { validateGalleryPack } from '../gallery/catalog'
import { migrateV1 } from '../migrate/v1'
import { defaults } from '../model'
import paper from '../../presets/paper.json'
import { profileIssues } from './profile'
import { themePackIssues } from './themePack'

// zod's built-in messages reach people and the AI's fix prompt; they must stay English and keep their wording.
describe('built-in schema messages', () => {
  it('reads the same in profile, pack and gallery feedback', async () => {
    const base = await migrateV1({ ...defaults, shortcuts: [] }, { id: () => 'p', now: () => '2026-01-01T00:00:00.000Z', add: () => Promise.reject(new Error('unused')) })
    const profile = { ...base, prefs: { ...base.prefs, openIn: 'popup', pageTitle: 'x'.repeat(81) }, widgets: base.widgets.map((widget, i) => i === 0 ? { ...widget, order: 'first' } : widget) }
    const expected = (language?: 'en' | 'zh-CN') => profileIssues(profile, language).map(issue => issue.expected)
    expect(expected()).toEqual(['Invalid option: expected one of "same-tab"|"new-tab"', 'Too big: expected string to have <=80 characters', 'Invalid input: expected number, received string'])
    expect(expected('en')).toEqual(['one of "same-tab"|"new-tab"', 'Too big: expected string to have <=80 characters', 'valid number'])
    expect(expected('zh-CN')).toEqual(['"same-tab"|"new-tab" 之一', 'Too big: expected string to have <=80 characters', '有效的number'])

    const pack = { ...paper, extra: 1, theme: { ...paper.theme, iconSize: 39.5 } }
    expect(themePackIssues(pack).map(issue => issue.expected)).toEqual(['Invalid input: expected int, received number', 'Unrecognized key: "extra"'])
    expect(themePackIssues(pack, 'zh-CN').map(issue => issue.expected)).toEqual(['有效的int', '不应包含未知字段（extra）'])

    expect(validateGalleryPack({ kind: 'mnt.theme-pack', packVersion: 2, meta: { name: ' ', author: 'a', tags: [], prompt: { en: 'x' } }, theme: { radius: 'big' } })).toEqual([
      'Metadata name: Too small: expected string to have >=1 characters',
      'Metadata tags: Too small: expected array to have >=1 items',
      'Metadata prompt.zh-CN: Invalid input: expected string, received undefined',
      'meta.name: non-empty name',
      'theme.radius: number 0-28',
    ])
  })
})
