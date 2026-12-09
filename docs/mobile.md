# Mobile browser support

Last reviewed: 2026-11-30

This project is distributed as a browser extension. A responsive extension page and a browser's extension API support are separate capabilities: a narrow viewport alone does not make an extension installable or allow it to replace a browser's new-tab page.

## Mobile capability check

| Browser | Install extensions | `chrome_url_overrides.newtab` | Sync reachable on this browser | `optional_host_permissions` |
| --- | --- | --- | --- | --- |
| Firefox for Android | Yes, from Mozilla's Android add-ons catalog; extensions must be compatible with Android. | No. MDN's browser-compat-data marks `firefox_android` unsupported for this feature. | Google Drive sync in the web app; an Android-compatible extension build could also use it. Not tied to Firefox Sync. | Yes. MDN browser-compat-data marks the Android entry as mirroring Firefox support. |
| Microsoft Edge for Android | Limited mobile extension support is documented by Microsoft; its mobile FAQ lists Adblock Plus and Coupons. Availability is determined by Edge's mobile catalog. | No supported mobile new-tab override is documented. Edge documents its own new-tab page and feed settings. | Google Drive sync in the web app through a normal OAuth redirect. | Not established by Microsoft's mobile extension documentation or MDN's browser-compat-data. Treat runtime host grants as unavailable until tested on the target Edge release. |
| Google Chrome for Android | No general Chrome extension installation path is documented for Android; Chrome's extension installation docs cover desktop platforms. | Unavailable because Chrome for Android does not provide the general extension platform. | Google Drive sync in the web app through a normal OAuth redirect. | Unavailable to a Chrome extension on Android. |
| Chrome for iPadOS | No general Chrome extension installation path is documented for iPadOS. | Unavailable. | Google Drive sync in the web app through a normal OAuth redirect. | Unavailable. |
| Edge for iPadOS | Microsoft's mobile FAQ documents Adblock Plus as a built-in content blocker, not a general WebExtension catalog. | No extension new-tab override is documented; Edge exposes its own new-tab settings. | Google Drive sync in the web app through a normal OAuth redirect. | Unavailable to a general extension. |

MDN's compatibility data is specific to the browser feature and is the source for Firefox Android's `newtab` and optional-host-permission rows. An omitted mobile browser in BCD is not proof of support. Where Microsoft documents a limited mobile extension feature but does not document these APIs, this page treats the API as unverified rather than assuming desktop Edge behavior applies.

## What users can reach

Firefox for Android can install compatible add-ons, but it cannot use this extension to replace the new-tab page. Edge for Android has limited extension support, but the official mobile documentation does not establish the API combination this project needs, and its documented new-tab page remains Edge's own page. Chrome on Android and Chrome/Edge on iPadOS do not offer this project's general extension surface; Edge's iPadOS content blocker is a separate built-in feature.

Google Drive sync is available from the web app on mobile browsers, including iOS Safari and Android Chrome, because it uses a normal OAuth redirect and Drive REST requests instead of extension APIs. The same Google account and Drive app folder are shared with the extensions.

Therefore, this extension is not reachable by opening a new tab in any of these mobile browsers. Users need another way to open the experience, such as a separately hosted web page bookmarked on the home screen or a browser-supported home-page shortcut. A `moz-extension://` or `chrome-extension://` URL is not a portable mobile entry point. This conclusion does not imply a mobile-only extension build.

## Touch and small screens

The website grid is modeless, so nothing on a phone requires entering an editing mode. A long press opens the website's menu (open, edit, move, select, remove); continuing to move after the long press drags the tile to reorder it, move it to another group, or merge it into a folder. Group titles, folders and the page background open their own menus by long press. Every drag has a tap-only equivalent in those menus, which is what keeps the grid usable with one finger.

Two things on a touch screen make that discoverable without costing a website above the fold. A `⋯` button on the group heading opens the group menu with a tap; it overhangs the heading so the grid does not move, and its menu also offers **Add group**. Until the first website menu opens, a one-line hint under the grid says that a long press edits or moves a website. On phones every control on the home page is at least 44×44 px (settings entry, search field, onboarding buttons, group buttons).

## Sources

- [MDN: `chrome_url_overrides`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/chrome_url_overrides)
- [MDN browser-compat-data: `chrome_url_overrides`](https://github.com/mdn/browser-compat-data/blob/main/webextensions/manifest/chrome_url_overrides.json)
- [MDN: `optional_host_permissions`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/optional_host_permissions)
- [MDN browser-compat-data: `optional_host_permissions`](https://github.com/mdn/browser-compat-data/blob/main/webextensions/manifest/optional_host_permissions.json)
- [Mozilla Support: Find and install add-ons on Firefox for Android](https://support.mozilla.org/en-US/kb/find-and-install-add-ons-firefox-android)
- [Microsoft Support: Edge for mobile FAQs](https://support.microsoft.com/en-us/microsoft-edge/microsoft-edge-for-mobile-faqs-29296eab-b76f-4a87-ac9c-9835da53465d)
- [Microsoft Learn: Edge mobile policies](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-mobile-policies)
- [Chrome for Developers: Install extensions](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions)
