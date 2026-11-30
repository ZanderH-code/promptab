import '../../../i18n/lazy'
import type { MessageKey } from '../../../i18n'
import { appearanceItems, fontCardsItem } from './appearance'
import { backgroundItems } from './background'
import { layoutItems } from './layout'
import { searchItems } from './search'
import { shortcutsItems } from './shortcuts'
import type { Ctx, Item } from './shared'
import { widgetsItems } from './widgets'

const withCard = (card: MessageKey, anchor: string, items: Item[]): Item[] => items.map(item => ({ ...item, card, anchor }))

export function canvasItems(ctx: Ctx): Item[] {
  return [
    ...withCard('wb.section.templates', 'layout', layoutItems(ctx)),
    ...withCard('wb.section.fonts', 'fonts', [fontCardsItem(ctx)]),
    ...withCard('wb.section.surface', 'appearance', appearanceItems(ctx)),
    ...withCard('wb.section.background', 'background', backgroundItems(ctx)),
    ...withCard('wb.section.shortcuts', 'shortcuts', shortcutsItems(ctx)),
    ...withCard('wb.section.widgets', 'widgets', widgetsItems(ctx)),
    ...withCard('wb.section.search', 'search', searchItems(ctx)),
  ]
}
