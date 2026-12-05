# Promptab 0.29.1 商店发布材料

0.29.0 is live in Edge Add-ons and the Chrome Web Store. 0.29.1 lets open pages follow Google Drive sync without a reload. Permissions and data use are unchanged.

## What's new — English

- **Open tabs stay in sync**: a new tab or web app page that stays open now picks up layout changes made on another device within about half a minute, without reloading.

## 更新内容 — 简体中文

- **已打开的页面自动跟上同步**：一直开着的新标签页或网页版，会在约半分钟内自动显示其他设备上改过的布局，无需刷新。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic, OpenAI, or custom OpenAI-compatible key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local). Browser built-in sync (chrome.storage.sync) is no longer used; 0.29.0 and later only read it once to remove data an earlier version stored there. To see storage in use: open a new tab, open the Workbench (right-edge handle or Ctrl/⌘\), change the theme, then open a new tab again; the change is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only). Data goes only to the hidden appDataFolder of the user's own Drive.

0.29.1 changes no permissions and no data use. To test it: open the Workbench → Backup & Safety → Google Drive sync and sign in with a Google account in two browsers. Change the theme in one; the other new tab, left open, picks up the change within about a minute without a reload.

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
