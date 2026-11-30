import { aiItems } from './rows/ai'
import { aboutItems } from './rows/about'
import { canvasItems } from './rows/canvas'
import { dataItems } from './rows/data'
import type { Ctx, Item, TabId } from './rows/shared'

export { TABS } from './rows/shared'
export type { Ctx, Item, TabId } from './rows/shared'
export { appearanceItems } from './rows/appearance'
export { backgroundItems } from './rows/background'
export { layoutItems } from './rows/layout'
export { widgetsItems } from './rows/widgets'
export { shortcutsItems } from './rows/shortcuts'
export { searchItems } from './rows/search'
export { aiItems } from './rows/ai'
export { dataItems } from './rows/data'
export { aboutItems } from './rows/about'
export { canvasItems } from './rows/canvas'
export { parsePosition } from './rows/background'

export function itemsFor(tab: TabId, ctx: Ctx): Item[] {
  switch (tab) {
    case 'ai': return aiItems(ctx)
    case 'canvas': return canvasItems(ctx)
    case 'backup': return [...dataItems(ctx), ...aboutItems(ctx)]
  }
}
