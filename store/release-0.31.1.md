# Promptab 0.31.1 商店发布材料

0.31.0 is live in Edge Add-ons and the Chrome Web Store. 0.31.1 is a maintenance and consistency release: lighter startup CSS and runtime, immediate Reduce motion updates, contrast-checked accent text in the workbench, portaled dialogs with complete keyboard focus traps, and consistent English and Chinese copy. Permissions and data use are unchanged.

## What's new — English

- **Lighter startup**: moved editor, backup, and dropdown styles out of the initial CSS bundle (-11 KB), removed unused drawer rules and i18n keys, and skipped wallpaper open-sequence locks when rotation on open is off.
- **Visual and dialog consistency**: fixed missing corner radii on backup cards, switched workbench accent text to contrast-checked tokens, portaled the keyboard help and theme export dialogs with complete Tab cycling, and added a size guard to nightTab backup imports.
- **Copy and motion**: changing Reduce motion now takes effect immediately, and English/Chinese labels, punctuation, and settings paths are consistent across the workbench.

## 更新内容 — 简体中文

- **启动更轻**：将编辑器、备份和下拉菜单样式移出首屏 CSS（减少约 11 KB），清理无用样式和 i18n 文案，仅在开启“每次打开切换壁纸”时申请序号锁。
- **界面与弹窗一致性**：修复备份卡片圆角令牌缺失，工作台强调色文字统一使用对比度校验后的令牌，键盘帮助与主题导出弹窗统一挂到顶层并补全键盘焦点循环，为 nightTab 备份导入增加大小校验。
- **文案与动效**：切换“减弱动效”后立即生效，统一中英文术语、标点与工作台路径指引。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic, OpenAI, or custom OpenAI-compatible key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local). Browser built-in sync (chrome.storage.sync) is no longer used; 0.29.0 and later only read it once to remove data an earlier version stored there. To see storage in use: open a new tab, drag one website onto another position in the grid, then open a new tab again; the new order is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only). Data goes only to the hidden appDataFolder of the user's own Drive.

0.31.1 changes no permissions and no data use.

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
