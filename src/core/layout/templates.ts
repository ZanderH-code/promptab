import type { ProfileV2 } from '../schema/profile'

export const LAYOUT_TEMPLATES = ['stacked', 'split', 'top-grid', 'websites', 'zen', 'dashboard', 'icon-split', 'banner', 'left-sidebar', 'bottom-dock', 'editorial-cards'] as const
export type LayoutTemplate = typeof LAYOUT_TEMPLATES[number]

/** Templates use the legacy area IDs where possible so migrated profiles keep their established widgets. */
export function templateGrid(template: LayoutTemplate): Pick<ProfileV2['layout'], 'areas' | 'columns' | 'rows' | 'breakpoints'> {
  switch (template) {
    case 'stacked': return { areas: ['overview', 'bookmarks'], breakpoints: { medium: { areas: ['overview', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['overview', 'bookmarks'], columns: ['1fr'] } } }
    case 'split': return { areas: ['bookmarks overview'], columns: ['minmax(0, 1fr)', 'minmax(280px, 0.7fr)'], breakpoints: { medium: { areas: ['overview', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['overview', 'bookmarks'], columns: ['1fr'] } } }
    case 'top-grid': return { areas: ['overview overview', 'bookmarks bookmarks'], columns: ['1fr', '1fr'], breakpoints: { medium: { areas: ['overview', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['overview', 'bookmarks'], columns: ['1fr'] } } }
    case 'websites': return { areas: ['bookmarks'], breakpoints: { medium: { areas: ['bookmarks'], columns: ['1fr'] }, narrow: { areas: ['bookmarks'], columns: ['1fr'] } } }
    case 'zen': return { areas: ['overview'], breakpoints: { medium: { areas: ['overview'], columns: ['1fr'] }, narrow: { areas: ['overview'], columns: ['1fr'] } } }
    case 'dashboard': return { areas: ['clock clock clock', 'date search links', 'bookmarks bookmarks bookmarks'], columns: ['minmax(0, 1fr)', 'minmax(0, 1fr)', 'minmax(0, 1fr)'], rows: ['auto', 'auto', 'auto'], breakpoints: { medium: { areas: ['clock', 'date', 'search', 'links', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['clock', 'date', 'search', 'links', 'bookmarks'], columns: ['1fr'] } } }
    case 'icon-split': return { areas: ['bookmarks divider overview'], columns: ['minmax(0, 1fr)', '1px', 'minmax(280px, 0.7fr)'], breakpoints: { medium: { areas: ['overview', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['overview', 'bookmarks'], columns: ['1fr'] } } }
    case 'banner': return { areas: ['.', 'banner', 'websites'], columns: ['1fr'], rows: ['22vh', 'auto', '1fr'], breakpoints: { medium: { areas: ['banner', 'websites'], columns: ['1fr'], rows: ['auto', '1fr'] }, narrow: { areas: ['banner', 'websites'], columns: ['1fr'], rows: ['auto', '1fr'] } } }
    case 'left-sidebar': return { areas: ['overview bookmarks'], columns: ['270px', '1fr'], breakpoints: { medium: { areas: ['overview', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['overview', 'bookmarks'], columns: ['1fr'] } } }
    case 'bottom-dock': return { areas: ['overview', '.', 'bookmarks'], columns: ['1fr'], rows: ['auto', '1fr', 'auto'], breakpoints: { medium: { areas: ['overview', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['overview', 'bookmarks'], columns: ['1fr'] } } }
    case 'editorial-cards': return { areas: ['overview search', 'bookmarks bookmarks'], columns: ['1fr', '1fr'], breakpoints: { medium: { areas: ['overview', 'search', 'bookmarks'], columns: ['1fr'] }, narrow: { areas: ['overview', 'search', 'bookmarks'], columns: ['1fr'] } } }
  }
}
