import type { ProfileV2 } from './schema/profile'
import type { Shortcut } from './model'

// Brand paths are embedded so starter icons render without a request to a site or icon catalog.
export const STARTER_SITES: Shortcut[] = [
  { id: 'starter-youtube', name: 'YouTube', url: 'https://www.youtube.com', color: '#ff0000', icon: 'Y', iconMode: 'brand', iconColorMode: 'brand', brand: { slug: 'youtube', title: 'YouTube', path: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z', hex: 'FF0000' } },
  { id: 'starter-gmail', name: 'Gmail', url: 'https://mail.google.com', color: '#ea4335', icon: 'G', iconMode: 'brand', iconColorMode: 'brand', brand: { slug: 'gmail', title: 'Gmail', path: 'M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z', hex: 'EA4335' } },
  { id: 'starter-maps', name: 'Google Maps', url: 'https://maps.google.com', color: '#4285f4', icon: 'M', iconMode: 'brand', iconColorMode: 'brand', brand: { slug: 'googlemaps', title: 'Google Maps', path: 'M19.527 4.799c1.212 2.608.937 5.678-.405 8.173-1.101 2.047-2.744 3.74-4.098 5.614-.619.858-1.244 1.75-1.669 2.727-.141.325-.263.658-.383.992-.121.333-.224.673-.34 1.008-.109.314-.236.684-.627.687h-.007c-.466-.001-.579-.53-.695-.887-.284-.874-.581-1.713-1.019-2.525-.51-.944-1.145-1.817-1.79-2.671L19.527 4.799zM8.545 7.705l-3.959 4.707c.724 1.54 1.821 2.863 2.871 4.18.247.31.494.622.737.936l4.984-5.925-.029.01c-1.741.601-3.691-.291-4.392-1.987a3.377 3.377 0 0 1-.209-.716c-.063-.437-.077-.761-.004-1.198l.001-.007zM5.492 3.149l-.003.004c-1.947 2.466-2.281 5.88-1.117 8.77l4.785-5.689-.058-.05-3.607-3.035zM14.661.436l-3.838 4.563a.295.295 0 0 1 .027-.01c1.6-.551 3.403.15 4.22 1.626.176.319.323.683.377 1.045.068.446.085.773.012 1.22l-.003.016 3.836-4.561A8.382 8.382 0 0 0 14.67.439l-.009-.003zM9.466 5.868L14.162.285l-.047-.012A8.31 8.31 0 0 0 11.986 0a8.439 8.439 0 0 0-6.169 2.766l-.016.018 3.665 3.084z', hex: '4285F4' } },
  { id: 'starter-wikipedia', name: 'Wikipedia', url: 'https://www.wikipedia.org', color: '#000000', icon: 'W', iconMode: 'brand', iconColorMode: 'brand', brand: { slug: 'wikipedia', title: 'Wikipedia', path: 'M12.09 13.119c-.936 1.932-2.217 4.548-2.853 5.728-.616 1.074-1.127.931-1.532.029-1.406-3.321-4.293-9.144-5.651-12.409-.251-.601-.441-.987-.619-1.139-.181-.15-.554-.24-1.122-.271C.103 5.033 0 4.982 0 4.898v-.455l.052-.045c.924-.005 5.401 0 5.401 0l.051.045v.434c0 .119-.075.176-.225.176l-.564.031c-.485.029-.727.164-.727.436 0 .135.053.33.166.601 1.082 2.646 4.818 10.521 4.818 10.521l.136.046 2.411-4.81-.482-1.067-1.658-3.264s-.318-.654-.428-.872c-.728-1.443-.712-1.518-1.447-1.617-.207-.023-.313-.05-.313-.149v-.468l.06-.045h4.292l.113.037v.451c0 .105-.076.15-.227.15l-.308.047c-.792.061-.661.381-.136 1.422l1.582 3.252 1.758-3.504c.293-.64.233-.801.111-.947-.07-.084-.305-.22-.812-.24l-.201-.021c-.052 0-.098-.015-.145-.051-.045-.031-.067-.076-.067-.129v-.427l.061-.045c1.247-.008 4.043 0 4.043 0l.059.045v.436c0 .121-.059.178-.193.178-.646.03-.782.095-1.023.439-.12.186-.375.589-.646 1.039l-2.301 4.273-.065.135 2.792 5.712.17.048 4.396-10.438c.154-.422.129-.722-.064-.895-.197-.172-.346-.273-.857-.295l-.42-.016c-.061 0-.105-.014-.152-.045-.043-.029-.072-.075-.072-.119v-.436l.059-.045h4.961l.041.045v.437c0 .119-.074.18-.209.18-.648.03-1.127.18-1.443.421-.314.255-.557.616-.736 1.067 0 0-4.043 9.258-5.426 12.339-.525 1.007-1.053.917-1.503-.031-.571-1.171-1.773-3.786-2.646-5.71l.053-.036z', hex: '000000' } },
  { id: 'starter-reddit', name: 'Reddit', url: 'https://www.reddit.com', color: '#ff4500', icon: 'R', iconMode: 'brand', iconColorMode: 'brand', brand: { slug: 'reddit', title: 'Reddit', path: 'M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z', hex: 'FF4500' } },
  { id: 'starter-amazon', name: 'Amazon', url: 'https://www.amazon.com', color: '#ff9900', icon: 'A', iconMode: 'brand', iconColorMode: 'brand', brand: { slug: 'amazon', title: 'Amazon', path: 'M15.93 17.09c-.18.16-.44.17-.64.06-.9-.75-1.06-1.09-1.55-1.8-1.49 1.52-2.54 1.97-4.46 1.97-2.28 0-4.05-1.41-4.05-4.22 0-2.2 1.19-3.69 2.89-4.43 1.48-.65 3.53-.76 5.1-.94v-.35c0-.65.05-1.42-.33-1.98-.34-.5-.98-.71-1.54-.71-1.04 0-1.97.54-2.2 1.64-.05.25-.23.49-.48.5l-2.66-.29c-.23-.05-.48-.24-.41-.58C6.23 2.7 9.16 1.72 11.77 1.72c1.34 0 3.09.35 4.15 1.38 1.34 1.25 1.25 2.91 1.25 4.72v4.28c0 1.29.53 1.85 1.04 2.55.18.25.21.55-.01.74-.56.47-1.57 1.35-2.13 1.85l-.14-.15zm-2.71-6.58v-.56c-1.94 0-4 .41-4 2.71 0 1.16.6 1.95 1.64 1.95.75 0 1.44-.47 1.86-1.24.52-.94.5-1.81.5-2.86zm7.75 8.15c-2.6 1.92-6.37 2.94-9.62 2.94-4.55 0-8.65-1.68-11.75-4.48-.24-.22-.03-.52.26-.35 3.35 1.95 7.49 3.12 11.77 3.12 2.89 0 6.06-.6 8.98-1.84.44-.19.81.29.36.61zm1.08-1.23c-.33-.43-2.2-.2-3.04-.1-.25.03-.29-.19-.06-.35 1.49-1.05 3.93-.75 4.21-.39.29.36-.08 2.8-1.47 3.96-.21.18-.42.08-.32-.15.31-.79 1.02-2.55.68-2.97z', hex: 'FF9900' } },
  { id: 'starter-chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com', color: '#10a37f', icon: '✦', iconMode: 'text' },
  { id: 'starter-outlook', name: 'Outlook', url: 'https://outlook.live.com', color: '#0078d4', icon: 'O', iconMode: 'brand', iconColorMode: 'brand', brand: { slug: 'microsoftoutlook', title: 'Microsoft Outlook', path: 'M1.5 5.5h11A1.5 1.5 0 0 1 14 7v10a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 0 17V7a1.5 1.5 0 0 1 1.5-1.5zM7 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 1 0 0-7.2zm0 1.7a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 1 1 0-3.8zM15.5 5.5h7A1.5 1.5 0 0 1 24 7v2.1l-4.25 2.55-4.25-2.55V5.5zm0 5.15 4.25 2.55L24 10.65V17a1.5 1.5 0 0 1-1.5 1.5h-7v-7.85z', hex: '0078D4' } },
]

const byId = new Map(STARTER_SITES.map(site => [site.id, site]))

export function isUnchangedStarterSite(item: Shortcut): boolean {
  const original = byId.get(item.id)
  if (!original) return false
  const legacyIcon = item.id === 'starter-amazon' ? 'shopping-bag' : item.id === 'starter-outlook' ? 'mail' : undefined
  const originals: Shortcut[] = [original]
  if (legacyIcon) {
    const textVariant: Shortcut = { id: original.id, name: original.name, url: original.url, color: original.color, icon: original.icon, iconMode: 'text' }
    originals.push(textVariant, { ...textVariant, iconMode: 'lucide', iconName: legacyIcon })
  }
  return originals.some(candidate => {
    const keys = Object.keys(candidate) as (keyof Shortcut)[]
    return Object.keys(item).length === keys.length && keys.every(key => JSON.stringify(item[key]) === JSON.stringify(candidate[key]))
  })
}

export function countUnchangedStarterSites(profile: ProfileV2): number {
  return profile.bookmarks.groups.reduce((total, group) => total + group.items.filter(isUnchangedStarterSite).length, 0)
}

export function removeUnchangedStarterSites(profile: ProfileV2): ProfileV2 {
  return {
    ...profile,
    bookmarks: {
      ...profile.bookmarks,
      groups: profile.bookmarks.groups.map(group => ({ ...group, items: group.items.filter(item => !isUnchangedStarterSite(item)) })),
    },
  }
}
