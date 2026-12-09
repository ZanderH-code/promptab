import { z } from './zod'
import { MessageError, type Language } from '../../i18n'
import { areaGridProblem, areaNames } from '../layout/grid'
import { localizeIssue } from './issueMessages'
import { isHttpUrl } from '../model'
import { DEFAULT_DIM, RANGES } from './defaults'

const nonempty = z.string().check(z.refine(value => value.trim().length > 0, { error: 'non-empty string' }))
const color = z.string().check(z.regex(/^#[\da-f]{6}$/i, { error: '#RRGGBB color' }))
const date = z.string().check(z.refine(value => Number.isFinite(Date.parse(value)), { error: 'valid date' }))
const asset = z.string().check(z.regex(/^mnt-asset:[a-f0-9]{64}$/, { error: 'mnt-asset:<64 hex>' }))
const template = z.string().check(z.refine(value => value.includes('{query}') && isHttpUrl(value.replaceAll('{query}', 'test')), { error: 'HTTP(S) URL containing {query}' }))

function ranged({ min, max }: { min: number; max: number }, integer = false) {
  const error = `${integer ? 'integer' : 'number'} ${min}-${max}`
  return z.number({ error }).check(z.refine(value => value >= min && value <= max && (!integer || Number.isInteger(value)), { error }))
}

export const baseColorsSchema = z.object({ bg: color, surface: color, text: color, accent: color })
const fontRefSchema = nonempty
const label = z.object({ 'zh-CN': nonempty, en: nonempty })
const variableBase = { name: z.string().check(z.regex(/^--[a-zA-Z_][\w-]*$/)), label }
/** A variable declaration whose select options and range unit use the given string rules. */
export const variableDecl = (option: z.ZodMiniType<string>, unit: z.ZodMiniType<string>) => z.discriminatedUnion('type', [
  z.object({ ...variableBase, type: z.literal('range'), min: z.number(), max: z.number(), unit, default: z.number() }).check(z.refine(v => v.min <= v.max && v.default >= v.min && v.default <= v.max)),
  z.object({ ...variableBase, type: z.literal('color'), default: color }),
  z.object({ ...variableBase, type: z.literal('toggle'), default: z.union([z.literal(0), z.literal(1)]) }),
  z.object({ ...variableBase, type: z.literal('select'), options: z.array(option).check(z.minLength(1)), default: option }).check(z.refine(v => v.options.includes(v.default))),
])
/** Variables as stored in a profile; kept loose so profiles saved by older versions still load. */
export const variableDeclSchema = variableDecl(nonempty, z.string())

export const linkSchema = z.object({
  id: nonempty, name: nonempty, url: z.string().check(z.refine(isHttpUrl, { error: 'HTTP(S) URL' })), color, icon: nonempty,
  image: z.optional(asset), iconMode: z.optional(z.enum(['auto', 'text', 'brand', 'lucide', 'emoji'])), iconName: z.optional(z.string().check(z.maxLength(100))), iconColorMode: z.optional(z.enum(['brand', 'accent', 'custom'])), brand: z.optional(z.object({ slug: nonempty.check(z.maxLength(100)), title: nonempty.check(z.maxLength(100)), path: z.string().check(z.minLength(1), z.maxLength(8192), z.regex(/^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/, { error: 'SVG path data' })), hex: z.string().check(z.regex(/^[\da-f]{6}$/i, { error: 'six-digit hex color' })), viewBox: z.optional(z.string().check(z.regex(/^0 0 \d{1,4} \d{1,4}$/, { error: 'SVG view box' }))) })), builtinName: z.optional(z.literal('sample-website')), builtinIcon: z.optional(z.literal('sample-website')),
  /** Tile look for one website: grid span, and a colour or image behind the icon at an opacity. */
  tile: z.optional(z.object({
    span: z.optional(z.enum(['wide', 'tall', 'large'])), background: z.optional(color), image: z.optional(asset), opacity: z.optional(ranged({ min: 0, max: 100 })),
    imageOpacity: z.optional(ranged({ min: 0, max: 100 })), accent: z.optional(color), border: z.optional(ranged({ min: 0, max: 16 })),
    align: z.optional(z.enum(['top-left', 'top-center', 'top-right', 'center-left', 'center-center', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right'])),
    direction: z.optional(z.enum(['vertical', 'horizontal'])), nameFirst: z.optional(z.boolean()), hideName: z.optional(z.boolean()), hideIcon: z.optional(z.boolean()),
    /** Space between icon and name, in the tile's em. */
    gap: z.optional(ranged({ min: 0, max: 5 })),
    iconScale: z.optional(ranged({ min: 0.25, max: 8 })), nameScale: z.optional(ranged({ min: 0.25, max: 4 })), rotate: z.optional(ranged({ min: -360, max: 360 })),
    offsetX: z.optional(ranged({ min: -20, max: 20 })), offsetY: z.optional(ranged({ min: -20, max: 20 })),
  })),
})

// Known props are typed; unknown props are tolerated so newer or AI-written packs still load.
const widgetBase = { id: nonempty, area: nonempty, order: z.number().check(z.int(), z.gte(0)), hidden: z.optional(z.boolean()) }
const textAlign = z.enum(['left', 'center', 'right'])
/** Props every widget accepts: scale and text alignment (inherited from the area when absent). */
const common = { size: z.optional(ranged(RANGES.widgetSize)), align: z.optional(textAlign) }
const separator = z.string().check(z.maxLength(8))
const separatorSpacing = ranged({ min: 0, max: 1 })
export const DATE_PARTS = ['weekday', 'day', 'month', 'year', 'weekNumber'] as const
const isoDate = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/), z.refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, { error: 'ISO date (YYYY-MM-DD)' }))
export const widgetSchema = z.discriminatedUnion('type', [
  z.object({
    ...widgetBase, type: z.literal('clock'),
    props: z.looseObject({
      ...common, hour12: z.optional(z.boolean()), seconds: z.optional(z.boolean()), hours: z.optional(z.boolean()), minutes: z.optional(z.boolean()),
      pad: z.optional(z.boolean()), separator: z.optional(separator), separatorSpacing: z.optional(separatorSpacing), eyebrow: z.optional(z.boolean()),
      words: z.optional(z.boolean()), meridiem: z.optional(z.boolean()), separatorAccent: z.optional(z.boolean()),
    }),
  }),
  z.object({
    ...widgetBase, type: z.literal('date'),
    props: z.looseObject({
      ...common, format: z.optional(z.enum(['full', 'custom'])), weekday: z.optional(z.boolean()), day: z.optional(z.boolean()), month: z.optional(z.boolean()), year: z.optional(z.boolean()),
      order: z.optional(z.array(z.enum(DATE_PARTS)).check(z.maxLength(5))), weekNumber: z.optional(z.boolean()), weekStart: z.optional(z.enum(['monday', 'sunday', 'saturday'])), separator: z.optional(separator), separatorSpacing: z.optional(separatorSpacing),
      weekdayStyle: z.optional(z.enum(['long', 'short'])), monthStyle: z.optional(z.enum(['long', 'short', 'numeric'])), ordinal: z.optional(z.boolean()), uppercase: z.optional(z.boolean()),
      dayStyle: z.optional(z.enum(['number', 'word'])), separatorAccent: z.optional(z.boolean()),
    }),
  }),
  z.object({ ...widgetBase, type: z.literal('search'), props: z.looseObject({ ...common, engine: z.optional(nonempty), namePlaceholder: z.optional(z.boolean()), findBookmarks: z.optional(z.boolean()) }) }),
  z.object({
    ...widgetBase, type: z.literal('bookmarks'),
    props: z.looseObject({ ...common, source: z.optional(nonempty), style: z.optional(z.enum(['tile', 'list', 'minimal', 'card', 'icon-only', 'block'])), maxColumns: z.optional(ranged({ min: 2, max: 10 }, true)), showGroupTitles: z.optional(z.boolean()), showAdd: z.optional(z.boolean()), iconColor: z.optional(z.enum(['per-site', 'accent'])), showUrl: z.optional(z.boolean()), groupDisplay: z.optional(z.enum(['folders', 'sections'])), openAll: z.optional(z.boolean()) }),
  }),
  z.object({ ...widgetBase, type: z.literal('greeting'), props: z.looseObject({ ...common, name: z.optional(z.string().check(z.maxLength(60))), transitional: z.optional(z.boolean()) }) }),
  z.object({ ...widgetBase, type: z.literal('text'), props: z.looseObject({ ...common, text: z.optional(z.string().check(z.maxLength(500))), muted: z.optional(z.boolean()) }) }),
  z.object({ ...widgetBase, type: z.literal('spacer'), props: z.looseObject({ ...common, height: z.optional(ranged({ min: 8, max: 400 })) }) }),
  z.object({ ...widgetBase, type: z.literal('toolbar'), props: z.looseObject({ ...common, actions: z.optional(z.array(z.enum(['accent', 'add', 'edit', 'settings'])).check(z.maxLength(4))), style: z.optional(z.enum(['icons', 'buttons'])), corner: z.optional(z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right'])) }) }),
  z.object({ ...widgetBase, type: z.literal('todo'), props: z.looseObject({ ...common, title: z.optional(z.string().check(z.maxLength(120))), items: z.array(z.object({ id: nonempty, text: z.string().check(z.maxLength(500)), done: z.boolean() })).check(z.maxLength(100)), hideCompleted: z.optional(z.boolean()) }) }),
  z.object({ ...widgetBase, type: z.literal('note'), props: z.looseObject({ ...common, title: z.optional(z.string().check(z.maxLength(120))), content: z.string().check(z.maxLength(10000)) }) }),
  z.object({ ...widgetBase, type: z.literal('countdown'), props: z.looseObject({ ...common, title: z.string().check(z.maxLength(120)), targetDate: isoDate, format: z.optional(z.enum(['days', 'detailed'])) }) }),
  z.object({ ...widgetBase, type: z.literal('weather'), props: z.looseObject({ ...common, city: z.optional(z.string().check(z.maxLength(120))), latitude: z.optional(z.number()), longitude: z.optional(z.number()), unit: z.optional(z.enum(['celsius', 'fahrenheit'])), showForecast: z.optional(z.boolean()), currentLocation: z.optional(z.boolean()) }) }),
])
export type Widget = z.infer<typeof widgetSchema>

// Parse a deliberately small track grammar, with limits on input and recursion.
function safeGridTrack(value: string): boolean {
  if (value.length > 512) return false
  let index = 0
  const whitespace = () => { while (/\s/.test(value[index] ?? '') && index < value.length) index++ }
  const parseTrack = (depth: number): boolean => {
    whitespace()
    if (depth > 4) return false
    const rest = value.slice(index)
    const atom = /^(?:\d*\.\d+|\d+)(?:fr|px|%|vh|vw)|^0(?![\w.%-])|^(?:auto|min-content|max-content)(?![\w-])/.exec(rest)
    if (atom) { index += atom[0].length; return true }
    const fn = /^(minmax|repeat)\(/.exec(rest)
    if (!fn) return false
    index += fn[0].length
    whitespace()
    if (fn[1] === 'repeat') {
      const count = /^\d+/.exec(value.slice(index))
      if (!count || Number(count[0]) < 1 || Number(count[0]) > 100) return false
      index += count[0].length
    } else if (!parseTrack(depth + 1)) return false
    whitespace()
    if (value[index++] !== ',') return false
    if (!parseTrack(depth + 1)) return false
    whitespace()
    if (value[index++] !== ')') return false
    return true
  }
  const valid = parseTrack(0)
  whitespace()
  return valid && index === value.length
}
const track = z.string().check(z.refine(safeGridTrack, { error: 'valid grid track size' }))
const grid = z.object({ areas: z.array(nonempty).check(z.minLength(1)), columns: z.optional(z.array(track)), rows: z.optional(z.array(track)) })
const nineGrid = z.enum(['top-left', 'top-center', 'top-right', 'center-left', 'center-center', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right'])
const sideWidth = ranged({ min: 0, max: 16 })
/** Look of one layout area: panel background, blur, full-bleed width and accent divider lines. */
export const areaStyleSchema = z.object({
  align: z.optional(nineGrid),
  background: z.optional(z.union([color, z.enum(['surface', 'accent', 'bg'])])),
  opacity: z.optional(ranged({ min: 0, max: 100 })),
  blur: z.optional(ranged(RANGES.blur)),
  bleed: z.optional(z.boolean()),
  padding: z.optional(ranged({ min: 0, max: 200 })),
  border: z.optional(z.object({ top: z.optional(sideWidth), right: z.optional(sideWidth), bottom: z.optional(sideWidth), left: z.optional(sideWidth) })),
})
export type AreaStyle = z.infer<typeof areaStyleSchema>
const percent = ranged({ min: 0, max: 100 })
const backgroundImage = z.object({
  asset, blur: ranged(RANGES.blur), grayscale: ranged(RANGES.grayscale), scale: ranged(RANGES.scale), vignette: ranged(RANGES.vignette), position: nonempty,
  /** How much of the image shows over the page colour (100 = fully). */
  opacity: z.optional(percent),
})
const backgroundVideo = z.object({
  asset, poster: asset, blur: ranged(RANGES.blur), grayscale: ranged(RANGES.grayscale),
  /** Zoom inside the frame, like an image wallpaper. */
  scale: z.optional(ranged(RANGES.scale)),
  opacity: z.optional(percent), vignette: z.optional(ranged(RANGES.vignette)),
})
const wallpaperRotation = z.object({ images: z.array(asset).check(z.minLength(2), z.maxLength(20)), interval: z.enum(['open', 'hour', 'day']) }).check(z.superRefine((rotation, ctx) => {
  if (new Set(rotation.images).size !== rotation.images.length) ctx.addIssue({ code: 'custom', path: ['images'], message: 'unique wallpaper assets' })
}))

export const profileV2Schema = z.object({
  schemaVersion: z.literal(2),
  meta: z.object({ id: nonempty, name: nonempty, builtinName: z.optional(z.literal('default-profile')), createdAt: date, updatedAt: date }),
  prefs: z.object({ language: z.enum(['system', 'zh-CN', 'en']), openIn: z.enum(['same-tab', 'new-tab']), openShortcutsInNewTab: z._default(z.boolean(), false), openSearchInNewTab: z._default(z.boolean(), false), keyboardShortcuts: z._default(z.boolean(), true), accentOnOpen: z._default(z.enum(['off', 'random', 'cycle']), 'off'), liftOnHover: z._default(z.boolean(), false), pageTitle: z.optional(z.string().check(z.maxLength(80))), reduceMotion: z.enum(['system', 'on', 'off']), reduceTransparency: z.enum(['system', 'on', 'off']) }),
  theme: z.object({
    preset: z.optional(nonempty), mode: z.enum(['dark', 'light', 'system']), color: baseColorsSchema, colorLight: z.optional(baseColorsSchema),
    font: z.object({ display: fontRefSchema, ui: fontRefSchema }), radius: ranged(RANGES.radius), shadow: ranged(RANGES.shadow), glass: ranged(RANGES.glass),
    density: z.enum(['compact', 'comfortable', 'spacious']), scale: ranged(RANGES.scale), iconShape: z.enum(['circle', 'rounded', 'square']), iconSize: z.number().check(z.int(), z.gte(40), z.lte(120)),
  }),
  background: z.object({
    type: z.enum(['theme', 'color', 'gradient', 'image', 'video', 'accent']), color: z.optional(color), gradient: z.optional(z.object({ angle: z.number(), stops: z.array(color).check(z.minLength(2), z.maxLength(3)) })),
    /** Wallpaper shade 0-80, independent of whether an image is set. */
    dim: z._default(ranged(RANGES.dim), DEFAULT_DIM), image: z.optional(backgroundImage),
    /** Accent colour laid over an image or video wallpaper, 0-100 %. */
    tint: z.optional(percent), video: z.optional(backgroundVideo), rotation: z.optional(wallpaperRotation),
    /** Opacity, blur, grayscale, zoom and vignette for the next image or video chosen (an import sets it before the file exists). */
    nextLook: z.optional(z.partial(z.object({ opacity: percent, blur: ranged(RANGES.blur), grayscale: ranged(RANGES.grayscale), scale: ranged(RANGES.scale), vignette: ranged(RANGES.vignette) }))),
  }),
  layout: z.extend(grid, {
    contentWidth: ranged(RANGES.contentWidth),
    align: nineGrid,
    gap: ranged(RANGES.gap), breakpoints: z.optional(z.object({ narrow: z.optional(grid), medium: z.optional(grid) })),
    areaStyles: z.optional(z.record(nonempty, areaStyleSchema)),
  }),
  widgets: z.array(widgetSchema),
  bookmarks: z.object({ groups: z.array(z.object({ id: nonempty, name: nonempty, builtinName: z.optional(z.literal('quick-links')), collapsed: z.boolean(), showName: z.optional(z.boolean()), openAll: z.optional(z.boolean()), items: z.array(z.extend(linkSchema, { builtinGroup: z.optional(z.literal('quick-links')) })) })) }),
  search: z.object({ engines: z.array(z.object({ id: nonempty, name: nonempty, builtinName: z.optional(z.literal('custom-search')), template })), defaultEngineId: nonempty }),
  custom: z.object({ css: z.string(), cssEnabled: z.boolean(), variables: z.array(variableDeclSchema), values: z.record(z.string(), z.union([z.string(), z.number()])), sourcePack: z.optional(z.object({ name: nonempty, importedAt: date })) }),
}).check(z.superRefine((profile, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
  const duplicates = (ids: string[], path: (index: number) => (string | number)[], message: string) => {
    const seen = new Set<string>()
    ids.forEach((id, index) => { if (seen.has(id)) issue(path(index), message); seen.add(id) })
  }
  duplicates(profile.bookmarks.groups.map(group => group.id), i => ['bookmarks', 'groups', i, 'id'], 'unique group id')
  const seenLinks = new Set<string>()
  profile.bookmarks.groups.forEach((group, g) => group.items.forEach((item, i) => {
    if (seenLinks.has(item.id)) issue(['bookmarks', 'groups', g, 'items', i, 'id'], 'unique bookmark id across all groups')
    seenLinks.add(item.id)
  }))
  duplicates(profile.widgets.map(widget => widget.id), i => ['widgets', i, 'id'], 'unique widget id')
  if (!profile.search.engines.some(engine => engine.id === profile.search.defaultEngineId)) issue(['search', 'defaultEngineId'], 'id of an existing search engine')
  duplicates(profile.search.engines.map(engine => engine.id), i => ['search', 'engines', i, 'id'], 'unique search engine id')

  const names = (areas: string[]) => new Set(areaNames(areas))
  const grids: { areas: string[]; path: string[] }[] = [{ areas: profile.layout.areas, path: ['layout', 'areas'] }]
  for (const key of ['narrow', 'medium'] as const) {
    const breakpoint = profile.layout.breakpoints?.[key]
    if (breakpoint) grids.push({ areas: breakpoint.areas, path: ['layout', 'breakpoints', key, 'areas'] })
  }
  for (const { areas, path } of grids) {
    const problem = areaGridProblem(areas)
    if (problem) issue(path, problem)
  }
  const sizedGrids = [{ grid: profile.layout, path: ['layout', 'columns'] }, ...Object.entries(profile.layout.breakpoints ?? {}).map(([key, grid]) => ({ grid, path: ['layout', 'breakpoints', key, 'columns'] }))]
  for (const { grid, path } of sizedGrids) {
    if (grid?.columns && grid.columns.length !== (grid.areas[0]?.trim().split(/\s+/).length ?? 0)) issue(path, 'one column size per area column')
  }
  for (const name of Object.keys(profile.layout.areaStyles ?? {})) {
    if (!names(profile.layout.areas).has(name)) issue(['layout', 'areaStyles', name], 'area listed in layout.areas')
  }
  profile.widgets.forEach((widget, i) => {
    for (const { areas, path } of grids) {
      if (!names(areas).has(widget.area)) issue(['widgets', i, 'area'], `area listed in ${path.join('.')}`)
    }
  })
}))

export type ProfileV2 = z.infer<typeof profileV2Schema>

export type ProfileIssue = { path: string; expected: string; value: string }

/** One schema issue with its dotted path and the offending value as text. */
export function describeIssue(value: unknown, issue: z.core.$ZodIssue): ProfileIssue {
  const actual = issue.path.reduce<unknown>((current, key) =>
    current != null && typeof current === 'object' ? (current as Record<PropertyKey, unknown>)[key] : undefined, value)
  let display: string
  try { display = typeof actual === 'string' ? actual : JSON.stringify(actual) ?? String(actual) }
  catch { display = String(actual) }
  return { path: issue.path.map(String).join('.') || '$', expected: issue.message, value: display }
}

/** Every validation problem in a candidate profile (empty when valid), for feedback to a person or an AI. */
export function profileIssues(value: unknown, language?: Language): ProfileIssue[] {
  const result = profileV2Schema.safeParse(value)
  return result.success ? [] : result.error.issues.map(issue => {
    const described = describeIssue(value, issue)
    return language ? localizeIssue(described, language) : described
  })
}

/** Parse a profile or throw a localizable error with the first invalid path. */
export function parseProfileV2(value: unknown, language?: Language): ProfileV2 {
  const result = profileV2Schema.safeParse(value)
  if (!result.success) {
    const described = describeIssue(value, result.error.issues[0])
    throw new MessageError('error.profileValidation', { ...(language ? localizeIssue(described, language) : described) })
  }
  return result.data
}
