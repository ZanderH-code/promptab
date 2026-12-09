import { z } from '../schema/zod'
import { RANGES } from '../schema/defaults'
import { baseColorsSchema, profileV2Schema, widgetSchema } from '../schema/profile'
import { packFontRefSchema, packVariableDeclSchema } from '../schema/packFields'
import { areaNames } from '../layout/grid'

/**
 * The theme pack an AI assistant is asked to write (v1: theme, background and css only).
 * Everything is optional so a pack may change just the colours or just the CSS; a field that is present
 * must be valid. Field rules mirror the profile schema, and `applyPack` re-validates the merged profile.
 */
export const PACK_KIND = 'mnt.theme-pack'
export const PACK_VERSION = 2

const themeShape = profileV2Schema.shape.theme.shape
const backgroundShape = profileV2Schema.shape.background.shape
const text = (error: string) => z.string({ error }).check(z.refine(value => value.trim().length > 0, { error }))

function number(range: { min: number; max: number }, integer = false) {
  const error = `${integer ? 'integer' : 'number'} ${range.min}-${range.max}`
  const base = z.number({ error }).check(z.gte(range.min, { error }), z.lte(range.max, { error }))
  return integer ? base.check(z.int({ error })) : base
}

const colors = z.object({
  bg: baseColorsSchema.shape.bg,
  text: baseColorsSchema.shape.text,
  accent: baseColorsSchema.shape.accent,
  surface: z.optional(baseColorsSchema.shape.surface),
})
const fontRef = packFontRefSchema

export const aiPackSchema = z.object({
  $schema: z.optional(z.string()),
  kind: z.optional(z.literal(PACK_KIND)),
  packVersion: z.optional(z.literal(PACK_VERSION)),
  cssApiVersion: z.optional(z.literal(1)),
  meta: z.optional(z.object({
    name: text('non-empty name'),
    description: z.optional(z.string()),
    author: z.optional(z.string()),
    createdWith: z.optional(z.string()),
    notes: z.optional(z.string()),
  })),
  theme: z.optional(z.object({
    mode: z.optional(themeShape.mode),
    color: z.optional(colors),
    colorLight: z.optional(colors),
    font: z.optional(z.object({ display: z.optional(fontRef), ui: z.optional(fontRef) })),
    radius: z.optional(number(RANGES.radius)),
    shadow: z.optional(number(RANGES.shadow)),
    glass: z.optional(number(RANGES.glass)),
    density: z.optional(themeShape.density),
    scale: z.optional(number(RANGES.scale)),
    iconShape: z.optional(themeShape.iconShape),
    iconSize: z.optional(number({ min: 40, max: 120 }, true)),
  })),
  background: z.optional(z.object({
    type: z.optional(z.enum(['theme', 'color', 'gradient', 'accent'])),
    color: backgroundShape.color,
    gradient: backgroundShape.gradient,
    dim: z.optional(number(RANGES.dim)),
  })),
  css: z.optional(z.string()),
  variables: z.optional(z.array(packVariableDeclSchema).check(z.superRefine((variables, ctx) => {
    const seen = new Set<string>()
    variables.forEach((variable, index) => {
      if (seen.has(variable.name) || /^--mnt-/i.test(variable.name)) ctx.addIssue({ code: 'custom', path: [index, 'name'], message: 'unique non-reserved variable name' })
      seen.add(variable.name)
    })
  }))),
  layout: z.optional(z.object({
    areas: z.optional(profileV2Schema.shape.layout.shape.areas),
    columns: profileV2Schema.shape.layout.shape.columns,
    rows: profileV2Schema.shape.layout.shape.rows,
    breakpoints: profileV2Schema.shape.layout.shape.breakpoints,
    areaStyles: profileV2Schema.shape.layout.shape.areaStyles,
    contentWidth: z.optional(profileV2Schema.shape.layout.shape.contentWidth),
    align: z.optional(profileV2Schema.shape.layout.shape.align),
    gap: z.optional(profileV2Schema.shape.layout.shape.gap),
  })),
  widgets: z.optional(z.array(widgetSchema)),
}).check(z.superRefine((pack, ctx) => {
  const { background } = pack
  if (background?.type === 'gradient' && !background.gradient) ctx.addIssue({ code: 'custom', path: ['background', 'gradient'], message: 'gradient required when type is "gradient"' })
  if (background?.type === 'color' && !background.color) ctx.addIssue({ code: 'custom', path: ['background', 'color'], message: 'color required when type is "color"' })
  if (pack.layout || pack.widgets) {
    const layout = pack.layout
    const profile = profileV2Schema.safeParse({
      schemaVersion: 2,
      meta: { id: 'ai-pack', name: 'AI pack', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      prefs: { language: 'en', openIn: 'new-tab', reduceMotion: 'system', reduceTransparency: 'system' },
      theme: { mode: 'dark', color: { bg: '#102932', surface: '#203942', text: '#eeeae5', accent: '#90d5cd' }, font: { display: 'system', ui: 'system' }, radius: 14, shadow: 40, glass: 0, density: 'comfortable', scale: 1, iconShape: 'circle', iconSize: 72 },
      background: { type: 'theme', dim: 35 },
      layout: { areas: ['overview', 'bookmarks'], contentWidth: 960, align: 'center-center', gap: 24, ...(pack.layout ?? {}) },
      widgets: pack.widgets ?? [
        { id: 'clock', type: 'clock', area: 'overview', order: 0, props: {} },
        { id: 'date', type: 'date', area: 'overview', order: 1, props: {} },
        { id: 'search', type: 'search', area: 'overview', order: 2, props: {} },
        { id: 'bookmarks', type: 'bookmarks', area: 'bookmarks', order: 3, props: {} },
      ],
      bookmarks: { groups: [{ id: 'default', name: 'Bookmarks', collapsed: false, items: [] }] },
      search: { engines: [{ id: 'search', name: 'Search', template: 'https://example.com/?q={query}' }], defaultEngineId: 'search' },
      custom: { css: '', cssEnabled: false, variables: [], values: {} },
    })
    if (!profile.success) for (const issue of profile.error.issues) {
      const path = issue.path.map(String)
      const packPath = path[0] === 'layout' ? ['layout', ...path.slice(1)] : path[0] === 'widgets' ? ['widgets', ...path.slice(1)] : ['layout']
      // Models repeat an identical row to make an area taller; say how to fix it, not only what is wrong.
      const hint = packPath.at(-1) === 'areas' && issue.message.startsWith('duplicate area') ? `; rows must differ, so keep one row and make it taller in ${[...packPath.slice(0, -1), 'rows'].join('.')}` : ''
      ctx.addIssue({ code: 'custom', path: packPath, message: issue.message + hint })
    }
    if (pack.widgets && layout?.areas) {
      const grids = [...(layout.areas ? [layout.areas] : []), ...Object.values(layout.breakpoints ?? {}).filter((grid): grid is NonNullable<typeof grid> => !!grid).map(grid => grid.areas)]
      const namesByGrid = grids.map(areaNames)
      for (let i = 0; i < pack.widgets.length; i++) {
        const widget = pack.widgets[i]
        if (grids.length && !namesByGrid.every(names => names.includes(widget.area))) ctx.addIssue({ code: 'custom', path: ['widgets', i, 'area'], message: `widget area \\"${widget.area}\\" must exist in every configured grid` })
      }
    }
  }
}))

export type AiPack = z.infer<typeof aiPackSchema>
export type PackPart = 'theme' | 'background' | 'css' | 'layout' | 'widgets'
export const PACK_PARTS: readonly PackPart[] = ['theme', 'background', 'css', 'layout', 'widgets']

/** Which parts a pack actually carries. */
export const partsOf = (pack: AiPack): Record<PackPart, boolean> => ({
  theme: !!pack.theme && Object.keys(pack.theme).length > 0,
  background: !!pack.background && Object.keys(pack.background).length > 0,
  css: typeof pack.css === 'string' || pack.variables !== undefined,
  layout: !!pack.layout && Object.keys(pack.layout).length > 0,
  widgets: !!pack.widgets?.length,
})

/** Nested key names the schema knows, derived from the schema itself so they cannot drift. */
export type KeyTree = { [key: string]: KeyTree | null }
export function keyTree(schema: unknown): KeyTree | null {
  let current = schema as { _zod?: { def: { innerType?: unknown; element?: unknown } }; shape?: Record<string, unknown> } | undefined
  // Look through optional, default and array wrappers to the object inside.
  while (current?._zod && (current._zod.def.innerType ?? current._zod.def.element)) current = (current._zod.def.innerType ?? current._zod.def.element) as typeof current
  const shape = current?.shape
  return shape ? Object.fromEntries(Object.entries(shape).map(([key, value]) => [key, keyTree(value)])) : null
}
export const PACK_KEYS = keyTree(aiPackSchema)!

/** Paths of keys the schema does not define (a warning, not an error). */
export function unknownKeys(value: unknown, tree: KeyTree | null = PACK_KEYS, path = ''): string[] {
  if (!tree || !value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value).flatMap(([key, child]) => {
    const here = path ? `${path}.${key}` : key
    return Object.hasOwn(tree, key) ? unknownKeys(child, tree[key], here) : [here]
  })
}
