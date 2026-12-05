# Promptab 0.30.0 商店发布材料

0.29.1 is live in Edge Add-ons and the Chrome Web Store. 0.30.0 replaces edit mode with direct editing of the website grid. Permissions and data use are unchanged.

## What's new — English

- **No more edit mode**: drag websites to reorder them (long-press first on phones), drop one on another to make a folder, or drag to Remove or Edit at the top.
- **Menus for everything**: right-click or long-press a website, a group title or the page for every action; "Move to…" places a website with one tap or the keyboard.
- **Select several websites** and move or remove them together; every change can be undone.

## 更新内容 — 简体中文

- **不再需要编辑模式**：直接拖动网站排序（手机上先长按），拖到另一个网站上合成文件夹，或拖到顶部的“移除”“编辑”。
- **菜单里就能完成所有操作**：右键或长按网站、分组标题或页面空白处即可打开菜单；“移动到…”一点即放，也支持键盘。
- **多选网站**后一起移动或移除；每次改动都能撤销。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic, OpenAI, or custom OpenAI-compatible key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local). Browser built-in sync (chrome.storage.sync) is no longer used; 0.29.0 and later only read it once to remove data an earlier version stored there. To see storage in use: open a new tab, drag one website onto another position in the grid, then open a new tab again; the new order is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only). Data goes only to the hidden appDataFolder of the user's own Drive.

0.30.0 changes no permissions and no data use. To test it: open a new tab, drag a website to a new position, right-click a website and choose "Move to…", then use the Undo button that appears after each change.

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
