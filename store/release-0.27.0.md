# Promptab 0.27.0 商店发布材料

0.26.0 is live in Edge Add-ons and the Chrome Web Store. 0.27.0 makes restoring and exporting backups across devices easier with cloud-drive sync folder support. Permissions are unchanged.

## What's new — English

- Onboarding card now has a direct "Restore from backup" button for new devices.
- Link a local cloud-drive sync folder (iCloud Drive, OneDrive, Dropbox, etc.) in Settings → Backup & import (Chrome / Edge) to export backups directly into it and automatically list `promptab-*.json` backups newest-first for one-click restore.
- Preview backup details (file name, website count, wallpaper status, export date) before restoring.

## 更新内容 — 简体中文

- 新设备首次引导卡新增「从备份恢复」入口，直达备份与导入页面。
- 设置 → 备份与导入新增「网盘同步文件夹」关联（Chrome / Edge）：旧设备可直接导出备份到本机网盘同步目录，新设备关联同一目录即可自动按时间列出最新备份并一键恢复。
- 选择备份后直接预览文件名、网站数量、是否含壁纸及导出时间，方便确认后再恢复。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic or OpenAI key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local) and, when the user turns on Browser Sync, sync data (chrome.storage.sync). To see it: open a new tab, open Settings (gear icon), change the theme, then open a new tab again; the change is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only).

0.27.0 changes no permissions. To test it: open a new tab, open Settings → Backup & import, link a local folder to export a backup directly into it and see it listed for one-click restore.

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
