# Promptab 0.29.0 商店发布材料

0.28.0 is live in Edge Add-ons and the Chrome Web Store. 0.29.0 redoes Google Drive sync around one account and one restore-or-back-up choice, adds sync to the hosted web app, removes browser built-in sync, and makes the one-color icon mode consistent. Permissions are unchanged.

## What's new — English

- **Simpler Google Drive sync**: sign in with one Google account and choose once whether to restore from the cloud or back up to it. After that, every profile, setting, saved theme, wallpaper, video, font and shortcut image syncs automatically, and you can undo the last pull.
- **Sync on the web and on phones**: the hosted web app signs in to the same Google account and shares the same data as the extension.
- **Browser sync removed**: Google Drive is now the one sync option. Turning it off never deletes your cloud copy; deleting it is a separate, explicit action.
- **Consistent one-color icons**: "One-color icons in the accent color" now turns every automatic site image into an accent-colored letter icon.

## 更新内容 — 简体中文

- **更简单的 Google 云端硬盘同步**：登录一个 Google 账号，首次选择「从云端恢复」或「备份到云端」即可，之后所有配置档、设置、已保存主题、壁纸、视频、字体和快捷方式图片都会自动同步，并可撤销最近一次拉取。
- **网页版和手机也能同步**：托管的网页版可登录同一个 Google 账号，与扩展共享同一份数据。
- **移除浏览器同步**：Google 云端硬盘成为唯一的同步方式。关闭同步不会删除云端副本；删除云端数据是单独的明确操作。
- **单色图标更统一**：开启「统一单色图标（强调色）」后，自动获取的网站图片都会换成强调色字母图标。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic, OpenAI, or custom OpenAI-compatible key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local). Browser built-in sync (chrome.storage.sync) is no longer used; 0.29.0 only reads it once to remove data an earlier version stored there. To see storage in use: open a new tab, open the Workbench (right-edge handle or Ctrl/⌘\), change the theme, then open a new tab again; the change is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only). Data goes only to the hidden appDataFolder of the user's own Drive.

0.29.0 changes no permissions. To test it: open the Workbench → Backup & Safety → Google Drive sync, sign in with a Google account, and choose Restore from cloud or Back up to cloud; edit a setting and it is saved to Drive automatically.

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
