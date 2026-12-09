# Promptab 0.31.0 商店发布材料

0.30.1 is live in Edge Add-ons and the Chrome Web Store. 0.31.0 makes everyday tasks take fewer steps: find saved websites as you type, change the accent in one pick, reorder groups from the group menu, switch light/dark from the page menu, restore a backup in one confirmation, copy a backup to the clipboard, and start in the browser's language. Startup is about 61 KB lighter. Permissions and data use are unchanged.

## What's new — English

- **Fewer steps for everyday tasks**: typing in the search box finds your saved websites (Enter still searches the web); an accent swatch at the page edge changes the colour in one pick; right-click or long-press the page to switch light/dark; Move up / Move down reorders groups straight from the group menu.
- **Backups and first run**: restoring opens the file picker at once and needs one confirmation, with Undo; Copy backup puts a backup on the clipboard; new installs start in the browser's language (English or 简体中文).
- **Phones and speed**: a tappable ⋯ on group headings, a long-press hint, 44 px controls throughout the home page, and about 61 KB less JavaScript at startup.

## 更新内容 — 简体中文

- **日常操作更少步骤**：在搜索框输入即可找到已保存的网站（回车仍搜索网页）；页面边缘新增强调色色块，一次选择即可换色；右键或长按页面空白处切换浅色/深色；分组菜单里直接上移、下移排序。
- **备份与首次使用**：恢复备份直接打开文件选择框，只需确认一次，可撤销；新增“复制备份”到剪贴板；新安装按浏览器语言显示（English 或简体中文）。
- **手机与速度**：分组标题新增可点的 ⋯ 按钮和长按提示，首页所有控件不小于 44px；启动时少加载约 61 KB JavaScript。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic, OpenAI, or custom OpenAI-compatible key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local). Browser built-in sync (chrome.storage.sync) is no longer used; 0.29.0 and later only read it once to remove data an earlier version stored there. To see storage in use: open a new tab, drag one website onto another position in the grid, then open a new tab again; the new order is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only). Data goes only to the hidden appDataFolder of the user's own Drive.

0.31.0 changes no permissions and no data use. "Copy backup" writes the user's own backup to the clipboard only when they click it, using the standard Clipboard API with no clipboard permission.

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
