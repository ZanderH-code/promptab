import { z } from './zod'
import { MessageError } from '../../i18n'
import type { Language } from '../../i18n'
import { localizeIssue } from './issueMessages'
import type { ProfileIssue } from './profile'
import { describeIssue, profileV2Schema } from './profile'
import { packFontRefSchema } from './packFields'

/**
 * Internal partial theme pack: the slice of a profile that a preset (or a future imported theme) may set.
 * Field rules come straight from the profile schema, so a pack can never express a value a profile rejects.
 * Wallpaper assets, bookmarks, layout, widgets, prefs and custom code are deliberately not expressible.
 */

const themeShape = profileV2Schema.shape.theme.shape
const backgroundShape = profileV2Schema.shape.background.shape
const dim = backgroundShape.dim._zod.def.innerType
const label = z.object({ 'zh-CN': z.string().check(z.minLength(1)), en: z.string().check(z.minLength(1)) })

const themePackThemeSchema = z.strictObject({
  mode: themeShape.mode,
  color: themeShape.color,
  colorLight: themeShape.colorLight,
  font: z.optional(z.object({ display: packFontRefSchema, ui: packFontRefSchema })),
  radius: z.optional(themeShape.radius),
  shadow: z.optional(themeShape.shadow),
  glass: z.optional(themeShape.glass),
  density: z.optional(themeShape.density),
  scale: z.optional(themeShape.scale),
  iconShape: z.optional(themeShape.iconShape),
  iconSize: z.optional(themeShape.iconSize),
})

const themePackBackgroundSchema = z.strictObject({
  type: z.enum(['theme', 'color', 'gradient', 'image', 'accent']),
  color: backgroundShape.color,
  gradient: backgroundShape.gradient,
  dim: z.optional(dim),
})

export const themePackSchema = z.strictObject({
  id: z.string().check(z.regex(/^[a-z][a-z0-9-]*$/, { error: 'lowercase id' })),
  name: label,
  description: z.optional(label),
  theme: themePackThemeSchema,
  /** Used as-is. For a pack with `wallpaper`, this is the safe fallback when the profile has no wallpaper. */
  background: z.optional(themePackBackgroundSchema),
  /** The pack wants the user's wallpaper: with one, show it with this glass and dim; without, use the fallbacks. */
  wallpaper: z.optional(z.strictObject({ glass: themeShape.glass, dim })),
  /** Contrast level the pack was authored for: 4.5 (AA, default) or 7 (AAA). */
  minContrast: z.optional(z.union([z.literal(4.5), z.literal(7)])),
}).check(z.superRefine((pack, ctx) => {
  const { background } = pack
  if (background?.type === 'gradient' && !background.gradient) ctx.addIssue({ code: 'custom', path: ['background', 'gradient'], message: 'gradient required for gradient background' })
  if (background?.type === 'color' && !background.color) ctx.addIssue({ code: 'custom', path: ['background', 'color'], message: 'color required for color background' })
}))

export type ThemePack = z.infer<typeof themePackSchema>

/** Every validation problem in a candidate pack (empty when valid). */
export function themePackIssues(value: unknown, language?: Language): ProfileIssue[] {
  const result = themePackSchema.safeParse(value)
  if (result.success) return []
  const issues = result.error.issues.map(issue => describeIssue(value, issue))
  return language ? issues.map(issue => localizeIssue(issue, language)) : issues
}

/** Parse a pack or throw a localizable error with the first invalid path. */
export function parseThemePack(value: unknown): ThemePack {
  const result = themePackSchema.safeParse(value)
  if (!result.success) throw new MessageError('error.profileValidation', { ...describeIssue(value, result.error.issues[0]) })
  return result.data
}
