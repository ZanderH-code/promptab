# Promptab 0.28.0 商店发布材料

0.27.0 is live in Edge Add-ons and the Chrome Web Store. 0.28.0 overhauls the settings experience into the Quiet Workbench v2.0 dual-pane layout with 3 focused tabs, unified theme sync, a cleaner home screen, 3 new layout templates, 3 new theme presets, and BYOK/AI workflow improvements. Permissions are unchanged.

## What's new — English

- **Quiet Workbench v2.0**: side-by-side resizable desktop workbench (`Ctrl/⌘\`) with a persistent Undo/Safe Mode header and 3 tabs (AI Studio, Canvas & Widgets, Backup & Safety) that automatically match your active theme.
- **Cleaner home screen**: hides settings behind a subtle right-edge handle when closed and trims the onboarding card so your custom new tab stays front and center.
- **New layouts & presets**: added Left Sidebar, Bottom Dock, and Editorial Cards templates, plus Dark Studio, Swiss White, and Deep Ink presets, compact horizontal bookmark cards, and inline shortcut management.
- **Faster AI workflow**: auto-preview on valid AI JSON paste, quick recent-snapshot switcher, and custom OpenAI-compatible Base URL support with optional session-only API key memory.

## 更新内容 — 简体中文

- **静谧工作台双栏模式 2.0**：桌面端左右分栏且支持拖拽调宽（`Ctrl/⌘\` 快速开关），常驻顶栏提供撤销步数与安全模式开关，合并为「AI 改版 / 画布与组件 / 备份与安全」三大分区，并随主页主题实时同步换肤。
- **首页更纯净**：正常状态下隐藏多余状态标签与显眼按钮，设置入口收纳为右边缘隐藏式把手，精简首次引导条。
- **新增布局与主题**：新增「左侧边栏」「底部 Dock」「编辑部卡片」3 套网格模板与「暗黑工作台」「瑞士纯白」「深海墨蓝」3 套预设，优化横向快捷卡片与工作台内直管快捷入口。
- **AI 改版升级**：粘贴合法回复自动切入实时预览、支持 Step 3 快速切换最近快照，直连模式新增自定义 OpenAI 兼容端点与会话内记住密钥选项。

## Notes for certification

```text
Promptab replaces the browser's new tab with a customizable dashboard. No Promptab account or login is required. Core features and manual AI copy/paste require no API key. Optional direct AI requests use a key supplied for that session and require the user's own Anthropic, OpenAI, or custom OpenAI-compatible key; provider charges may apply.

The storage permission saves the user's profiles, settings, shortcuts, theme, undo history and wallpapers (chrome.storage.local) and, when the user turns on Browser Sync, sync data (chrome.storage.sync). To see it: open a new tab, open the Workbench (right-edge handle or Ctrl/⌘\), change the theme, then open a new tab again; the change is kept.

The identity permission is used only by chrome.identity.launchWebAuthFlow to open Google's sign-in page when the user turns on Google Drive sync (scopes openid and drive.appdata only).

0.28.0 changes no permissions. To test it: open a new tab, hover the right-edge handle (or press Ctrl/⌘\) to open the Quiet Workbench, switch between AI Studio, Canvas & Widgets, and Backup & Safety, pick a theme preset or layout template, and watch the canvas and workbench update together.

Required permissions are storage, unlimitedStorage, identity and Chromium's favicon permission. Optional bookmarks permission is requested only when the user chooses browser bookmark folders. Optional host permissions for Anthropic, OpenAI, Open-Meteo, BigDataCloud and www.googleapis.com are requested only when the corresponding direct AI, weather or Google Drive action is used.

All executable extension code is packaged. Promptab does not fetch or execute remote code. The extension_pages CSP is: script-src 'self'; object-src 'none'; font-src 'self' data: blob:
```
