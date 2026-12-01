# Promptab Privacy Policy

**Effective date: 2026-11-22**

Promptab is a browser new-tab extension. It is designed to keep user data in the browser and does not include an account system, advertising SDK, analytics, telemetry, or a remote application server.

## Data stored on your device

The extension stores its settings and preferences (including keyboard shortcuts and accent behavior), profiles, bookmarks/shortcuts, layout and theme choices, custom CSS, saved and imported themes, and locally added images or fonts in browser-managed storage. These features do not contact a Promptab service. Saved themes and uploaded files are included only if you turn on Google Drive sync.

The separately hosted web version has its own browser-local storage and IndexedDB. Its data is separate from extension storage, even in the same browser, and neither version sends saved settings to a Promptab server. Browser-bookmark import depends on extension APIs and is unavailable in the web version. Google Drive sync works in both.

## Optional browser-bookmark access

The extension declares the `bookmarks` permission as optional. It requests that permission only when you choose the browser-bookmark import action. If you grant it, the extension reads the browser bookmark tree to show selectable folders and copies the folders and links you choose into the extension's own local profile. It does not continuously monitor bookmarks. If you decline, bookmark import is unavailable and the rest of the new-tab experience remains usable.

## Network requests and navigation

The extension does not operate a general background data-collection channel. Network activity can still occur as a direct result of features you use:

- When automatic website icons are enabled, icon discovery runs in the background with at most three concurrent image requests. Chromium can use the browser's extension favicon endpoint (`/_favicon/`, through the browser favicon API). Other candidates are requested from the shortcut site's own origin: `/apple-touch-icon.png`, `/apple-touch-icon-precomposed.png`, `/favicon.svg`, `/favicon-32x32.png`, and `/favicon.ico`. Before making any request, Promptab checks a bundled domain index built from the Simple Icons catalogue; when the shortcut's site matches, it displays the bundled brand mark from files packaged inside the extension, without making a network request. For a small bundled list of known sites, Promptab may also request the official icon URLs listed in that list, which can be on the site's own origin or on a CDN such as Google gstatic, Microsoft onecdn, TradingView static, or CoinMarketCap static hosts. These requests tell the relevant website or CDN that an icon was requested. The best result, a brand result, or a failure is cached separately per site under `mnt.iconCache:v3` in `localStorage` (success: 7 days; a stale success may still be shown while it is revalidated for up to 30 days; failures retry after 1 hour, then 6 hours, then daily). A fresh cache entry is shown without new requests. Existing `mnt.iconCache:v2` entries in extension `storage.local` are migrated once. Sites with a product path, such as Google Maps, keep a separate entry for that path. This cache is not part of profiles, backups, or sync. A custom image or manually selected icon mode avoids automatic icon discovery.
- When you submit a search, the browser navigates to the search URL template configured in your settings. Your query is sent to the search provider you selected, under that provider's privacy policy.
- When you open a shortcut, the browser navigates to that website. The destination receives the request according to its own policies.
- The optional weather widget uses Open-Meteo, and the extension asks for access to its two hosts the first time you search for a city or use your location. City search sends the text you type to `https://geocoding-api.open-meteo.com/*`. Once you have chosen a place, opening a new tab loads its forecast by sending the saved coordinates to `https://api.open-meteo.com/*`, at most about once every 30 minutes thanks to the local cache. Current location is read once, only when you click the location button; the extension does not track location in the background. To show the place name instead of "Current location", those coordinates and the display language are sent once to BigDataCloud's free client-side reverse geocoder (`https://api.bigdatacloud.net/*`, optional access asked for in the same click); the name is saved with the widget. Weather responses are cached locally and may be shown with their last-updated time when offline. Removing the weather widget stops all weather requests.

Google Drive sync is an option, off by default, offered in builds that include a Google sign-in client and in the hosted web app. It lets Chrome, Edge, Firefox and the web app share the same data. In the extension, signing in uses the `identity` permission to open Google's sign-in page and asks for optional access to `https://www.googleapis.com/*`; on Firefox it also asks for the optional `bookmarksInfo` and `authenticationInfo` data-collection consent. The web app redirects the page to Google instead and requests no extension permissions. Promptab requests only the `drive.appdata` scope, so it can read and write only its own hidden app folder in your Google Drive, never your other files.

The synced data is the whole collection: every profile (each device keeps its own active profile), device-independent settings, saved themes, and uploaded wallpapers, videos, fonts and shortcut images. Google processes it under its terms. The data is stored as one state file, `promptab-state.json`, plus one content-addressed file per uploaded image or font, `promptab-asset-<sha256>`. AI API keys, Google sign-in tokens and the local sync bookkeeping never sync.

On the first sign-in, an empty app folder is backed up automatically. If it already contains Promptab data, Promptab shows its last-updated time and profile count and asks you to restore that copy or replace it with this device. After that it merges changes automatically by section and modification time, with no prompts. The short-lived Google access token is kept only in the browser session (extension `storage.session`, or page session storage on the web), never in backups, sync data or a Promptab server. Sign-in also returns your Google account's stable ID (the `openid` `sub` value, not your name or email); it is kept in local storage so renewal stays on the same account, and a different account makes the device ask which copy to keep instead of syncing automatically. Turning sync off or deleting its data removes the token and this ID. While sync is on, Promptab contacts Google Drive when a new tab opens, after you change synced data, and when you return to a tab. "Delete Google Drive data" removes the files; you can also revoke Promptab's access in your Google Account.

The extension does not sell personal information or use these direct feature requests for its own analytics.

## Backups, exports, and AI features

Infinity New Tab backups are parsed locally after you choose a file. Promptab does not upload the backup or download its remote images and cloud wallpapers. Fresh installs include editable starter sites with bundled icons; displaying them does not contact their websites.

Backup and export actions create files or copied data only when you request them. The AI workbench prepares and validates theme/profile data locally. You can copy a prompt to an AI service yourself, or optionally send it directly using your own Anthropic or OpenAI API key. Direct sending requests optional access to the selected provider's fixed origin, `https://api.anthropic.com/*` or `https://api.openai.com/*`, when you click send. It sends the prompt, selected model and API key directly to that provider. Anthropic browser requests include `anthropic-dangerous-direct-browser-access: true`; OpenAI requests use bearer authentication. The prompt includes your request, a short outline of your page (light or dark mode, background type, layout areas and widget types; no website names or addresses) and, unless you untick the option, your current theme settings and custom CSS. Bookmarks, website names and addresses, and images are never included. Copying the prompt yourself uses the same content. The key is held only in active page session memory and is not written to browser storage or uploaded to Promptab; it is cleared when the page session ends. The chosen method, provider and model name are remembered in `localStorage` on this device. Provider privacy policies and charges apply; API use may incur fees. Provider replies are placed in the workbench for local validation.

## Web version storage and network behavior

The web app stores settings in that site's local storage and larger assets in browser-local IndexedDB. This store is separate from extension storage. To migrate a setup between the web app and extension, export a backup through **Settings → Data → Export backup**, then import the file in the other version. Import validates the backup before applying it. Backups remain under your control.

The web app has no extension APIs, so browser-bookmark import is unavailable. Google Drive sync is available on the web with the same Google account and hidden app folder; when you use it, the page redirects to `accounts.google.com` to sign in and sends Drive requests to `https://www.googleapis.com/*`. The app can also contact services when you use their features: the GitHub Pages host for the theme gallery and selected packs; Open-Meteo for city searches and weather after you request it; search providers and shortcut sites when you open their URLs; and Anthropic or OpenAI when you choose direct BYOK sending. The web BYOK request goes directly from your browser to the selected provider, including Anthropic's `anthropic-dangerous-direct-browser-access: true` header for Anthropic requests. Provider terms, privacy policies and charges apply. The site host serves the static page and assets; it does not receive your saved app settings through a Promptab application server.

## Data deletion

You can remove extension data through the extension's reset or delete controls, or through your browser's extension storage/site-data controls. Uninstalling the extension removes its browser-managed extension storage, subject to the browser's own behavior and any files you exported yourself.

## Changes and contact

This policy may be updated when the extension's data practices change. The repository that distributes Promptab is the source for the current policy and project contact details.

This policy is informational and is not legal advice.

---

## 中文摘要

Promptab 不包含账号、广告 SDK、分析或遥测服务。设置、配置文件、书签/快捷方式、主题、自定义 CSS 以及本地图片和字体保存在浏览器扩展存储中；只有启用 Google 云端硬盘同步时，已保存主题和上传文件才会随之同步。`bookmarks` 权限为可选权限，仅在你主动选择导入浏览器书签时请求；拒绝后仍可使用其他功能。

Google 云端硬盘同步是默认关闭的选项，在包含 Google 登录客户端的扩展版本和托管的网页版中提供，可让 Chrome、Edge、Firefox 和网页版共享同一份数据。在扩展中登录时会使用 `identity` 权限打开 Google 登录页面，并请求 `https://www.googleapis.com/*` 的可选访问权限；在 Firefox 中还会请求可选的 `bookmarksInfo` 和 `authenticationInfo` 数据收集许可。网页版则整页跳转到 Google，不请求扩展权限。Promptab 只请求 `drive.appdata` 范围，只能读写你 Google 云端硬盘中它自己的隐藏应用文件夹，无法访问你的其他文件。

同步的是完整数据：所有配置档（每台设备各自保留当前配置档）、与设备无关的设置、已保存主题，以及上传的壁纸、视频、字体和快捷方式图片。由 Google 根据其条款处理。数据保存为一个状态文件 `promptab-state.json`，每张上传图片或字体另存为按内容寻址的文件 `promptab-asset-<sha256>`。AI API 密钥、Google 登录令牌和本地同步记录永远不会同步。

首次登录时，如果应用文件夹为空，会自动备份；如果其中已有 Promptab 数据，Promptab 会显示更新时间和配置档数量，让你选择恢复该副本或用此设备替换。此后会按区块和修改时间自动合并，不再询问。短期有效的 Google 访问令牌只保存在浏览器会话中（扩展的 `storage.session` 或网页的页面会话存储），不会进入备份、同步数据或 Promptab 服务器。登录还会返回你 Google 账号的稳定 ID（`openid` 的 `sub` 值，不含姓名或邮箱），保存在本地存储中，使续期始终使用同一账号；换成其他账号时，设备会先让你选择保留哪份副本，而不会自动同步。关闭同步或删除其数据时会移除令牌和该 ID。同步开启期间，Promptab 会在打开新标签页、修改同步数据以及回到标签页时联系 Google 云端硬盘；「删除 Google 云端硬盘数据」会删除这些文件，你也可以在 Google 账号中撤销 Promptab 的访问权限。

AI 工作台可以手动复制提示包，也可以使用你自己的 API 密钥直接发送给 Anthropic 或 OpenAI。点击发送时会请求所选服务商域名的可选访问权限，并向其发送提示包、模型和密钥；提示包包含你的需求、页面的简要情况（深浅色模式、背景类型、布局区域和组件类型，不含网站名称或地址），以及（除非你取消勾选）当前的主题设置和自定义 CSS；书签、网站名称和地址以及图片永远不会包含在内。手动复制的提示包内容相同。密钥仅保留在当前页面会话内存中，不写入浏览器存储，也不会上传给 Promptab；页面会话结束后即被清除。所选方式、服务商和模型名称会保存在本设备的 `localStorage` 中。Anthropic 浏览器直连请求会带有 `anthropic-dangerous-direct-browser-access: true` 请求头。服务商的隐私政策和收费标准适用，API 使用可能产生费用。

网页版将设置保存在网站本地存储中，并将较大的资源保存在浏览器本地 IndexedDB 中，与扩展存储分开。可通过「设置 → 数据 → 导出备份」再在另一个版本中导入来迁移配置。网页版无法使用依赖扩展 API 的浏览器书签导入。Google 云端硬盘同步在网页版中同样可用，使用同一个 Google 账号和隐藏应用文件夹；启用后页面会跳转到 `accounts.google.com` 登录，并向 `https://www.googleapis.com/*` 发送云端硬盘请求。使用画廊、天气、搜索、快捷方式或 BYOK 时，浏览器会直接联系相应的网站或服务提供商；提供商条款和隐私政策适用。

Infinity 新标签页备份在你选择文件后仅在本地解析，不上传备份，也不下载其中的远程图片或云端壁纸。全新安装提供可编辑的初始网站和内置图标，展示时不会联系对应网站。

启用自动网站图标后，图标探测会在后台进行，并发图片请求最多为 3 个。Chromium 可使用浏览器 favicon 接口；其他候选会从快捷方式网站自身的 origin 请求：`/apple-touch-icon.png`、`/apple-touch-icon-precomposed.png`、`/favicon.svg`、`/favicon-32x32.png` 和 `/favicon.ico`。在发出任何请求之前，Promptab 会先查询由 Simple Icons 图标目录生成的内置域名索引；如果快捷方式对应的网站匹配，就直接显示打包在扩展内的品牌图标，不发出网络请求。对于内置清单中的少量已知网站，Promptab 还可能请求该清单列出的官方图标网址；这些网址可能位于网站自身的 origin，也可能位于 Google gstatic、Microsoft onecdn、TradingView static、CoinMarketCap static 等 CDN 主机。这些请求会让相应网站或 CDN 知道有人请求了图标。每个网站的最佳结果、品牌结果或失败结果会按 `mnt.iconCache:v3` 单独缓存在 `localStorage`（成功 7 天；过期成功结果可在最多 30 天内继续显示并在后台重新验证；失败后依次等待 1 小时、6 小时、24 小时再重试）。命中新鲜缓存时不会发出新请求。扩展 `storage.local` 中的旧 `mnt.iconCache:v2` 条目会一次性迁移。带产品路径的网站（例如 Google Maps）会为该路径使用单独条目。缓存不属于配置文件、备份或同步数据。自定义图片或手动选择的图标模式不会启动自动图标探测。搜索提交会把查询发送到你配置的搜索服务，打开快捷方式会访问对应网站。壁纸和快捷方式图片在本地管理，不会从远程网址获取。可选天气组件使用 Open-Meteo：第一次搜索城市或使用定位时，扩展会请求访问 Open-Meteo 的两个域名。城市搜索会发送你输入的文字；选好地点后，打开新标签页会发送已保存的坐标来加载天气，借助本地缓存大约每 30 分钟最多请求一次。只有点击定位按钮时才读取一次当前位置，不会在后台持续跟踪。天气结果会在本地缓存，离线时可以显示缓存和更新时间。删除天气组件后不再发出任何天气请求。这些请求由你主动使用的功能触发，并受目标服务的隐私政策约束。扩展本身不通过这些请求进行分析或出售个人信息。
