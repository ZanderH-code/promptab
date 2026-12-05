# Promptab 0.30.1 商店发布材料

0.30.0 is live in Edge Add-ons and the Chrome Web Store. 0.30.1 ships 10 UX and accessibility fixes across folders, search, context menus, contrast, toasts, backup, BYOK and settings inputs. Permissions and data use are unchanged.

## What's new — English

- **Folder editing & context menus**: editing a website inside an open folder keeps keyboard focus inside the editor; right-clicking the search box opens Search settings; context menus close on outside taps/clicks and Tab, stop Escape from closing dialogs underneath, and have 44px touch targets.
- **Search & visual polish**: added a visible search focus ring, a Clear button while typing, Safe-Mode-safe Escape blur, higher contrast on danger confirm buttons and dark-mode form errors, properly aligned multi-select checkmarks in list/minimal/card layouts, and stacked toasts that clear mobile safe areas and the desktop workbench.
- **Settings & BYOK safety**: switching AI providers keeps each provider's API key separate, Escape reverts edits in hex color and custom search URL fields without closing Settings, and Backup's inline Undo button is styled and clears on export.

## 更新内容 — 简体中文

- **文件夹编辑与右键菜单修复**：在打开的文件夹内编辑网站时弹窗不再丢焦点；右键搜索栏正确打开搜索设置；右键菜单支持外部点击与 Tab 关闭、Esc 不再连关底层弹窗，触屏菜单项达到 44px 点击热区。
- **搜索与视觉细节优化**：搜索框新增聚焦环、输入清除按钮与空输入 Esc 失焦；提升浅色危险按钮与深色表单错误对比度；列表/极简/卡片布局多选角标对齐图标；错误提示与撤销提示统一堆叠并避让移动端安全区与桌面工作台。
- **设置与 BYOK 安全性**：切换 AI 提供商时按提供商隔离 API Key；颜色十六进制与自定义搜索 URL 输入框按 Esc 回滚而不误关设置抽屉；备份面板内联撤销按钮补齐样式并在导出时清理陈旧状态。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic, OpenAI, or custom OpenAI-compatible key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local). Browser built-in sync (chrome.storage.sync) is no longer used; 0.29.0 and later only read it once to remove data an earlier version stored there. To see storage in use: open a new tab, drag one website onto another position in the grid, then open a new tab again; the new order is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only). Data goes only to the hidden appDataFolder of the user's own Drive.

0.30.1 changes no permissions and no data use. It fixes 10 UX and accessibility issues (folder editor focus, search/date context menus, search focus ring and clear button, context menu dismissal, toast stacking, danger/error contrast, selection mark placement, backup Undo state, per-provider BYOK keys, and Escape revert in settings inputs).

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
