import { moveBookmarks } from './moveBookmarks'
import type { Edit, Group } from './types'

const order = (groups: Group[]) => groups.map(group => `${group.id}:${group.items.map(item => item.id).join(',')}`).join('|')
const unlessSame = (before: Group[], after: Group[]) => order(before) === order(after) ? before : after

/**
 * Pure. Websites are only ever moved, except by `remove`. An edit that changes nothing (a drop back in
 * place, a drop into the group the websites are already in) returns `groups` itself, so the caller can
 * skip it and leave no empty undo step.
 */
export function applyEdit(groups: Group[], edit: Edit): Group[] {
  switch (edit.kind) {
    case 'move': return unlessSame(groups, moveBookmarks(groups, [...edit.ids], edit.to.group, edit.to.before ?? undefined))
    case 'into': {
      const target = groups.find(group => group.id === edit.group)
      if (!target || edit.ids.every(id => target.items.some(item => item.id === id))) return groups
      return moveBookmarks(groups, [...edit.ids], edit.group)
    }
    case 'remove': {
      const removed = new Set<string>(edit.ids)
      return unlessSame(groups, groups.map(group => ({ ...group, items: group.items.filter(item => !removed.has(item.id)) })))
    }
    case 'merge': {
      const moving = new Set<string>([edit.onto, ...edit.ids])
      const all = groups.flatMap(group => group.items)
      const onto = all.find(item => item.id === edit.onto)
      if (!onto || edit.ids.includes(edit.onto) || groups.some(group => group.id === edit.folder.id)) return groups
      const items = [onto, ...all.filter(item => item.id !== edit.onto && moving.has(item.id))]
      if (items.length < 2) return groups
      return [
        ...groups.map(group => ({ ...group, items: group.items.filter(item => !moving.has(item.id)) })),
        { id: edit.folder.id, name: edit.folder.name, collapsed: false, items },
      ]
    }
  }
}
