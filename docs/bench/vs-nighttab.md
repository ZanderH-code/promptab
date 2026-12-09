# Promptab vs nightTab: everyday tasks

A rerunnable yardstick for "ten times nicer than nightTab". Each task runs from a fresh browser profile in both apps, through the shortest path a person would find in the visible UI. There is no storage seeding and no hidden API. Raw numbers, the exact click path of every run and failure reasons are in [`vs-nighttab.json`](vs-nighttab.json).

Run on 2026-12-08 against Promptab `origin/main` 34cda6b (0.30.1, extension build) and the hosted nightTab at `https://zombiefox.github.io/nightTab/`. Headless Chromium 156 on an ARM Linux server. Desktop is 1440×900 with a mouse. Phone is 390×844 with touch, where right-click becomes a long-press.

## How to rerun

```sh
npx vite build --outDir /tmp/bench-dist && node scripts/build-brand-catalog.mjs /tmp/bench-dist
npx vite preview --outDir /tmp/bench-dist --host 127.0.0.1 --port 4182 --strictPort &
npx vite-node scripts/bench-vs-nighttab.ts            # about 6 minutes; writes the JSON and shots/
npx vite-node scripts/bench-vs-nighttab.ts -- --only find,accent --viewport desktop --no-perf
```

The bench drives the extension build served by `vite preview`, not the web build. The extension is what store users install, and its first run differs from the web build: the web build forces English (gap 4).

**Actions** count what a human must do. A click or tap is one. A typed string is one keyboard entry, and so is a single key or chord. A drag is one. An OS dialog pick (file chooser, colour picker) is one. Text that has to be replaced costs one more for select-all.

**Time** is the wall time of the scripted flow. The harness pauses 80–150 ms after each step and holds 800 ms per long-press, so time mostly tracks the action count. Differences under about a second are not app speed.

## Tasks

| Task (desktop) | Promptab actions (time) | nightTab actions (time) |
| --- | --- | --- |
| Add 5 websites | 15 (3.9 s) | 40 (9.7 s) |
| Edit one website's name and URL | 9 (2.0 s) | 11 (2.6 s) |
| Move a website to another group | 3 (0.6 s) | 7 (1.8 s) |
| Create a group / folder | 4 (1.4 s) | 5 (1.2 s) |
| Reorder groups (move the second group first) | **7 (2.1 s)** | 3 (1.6 s) |
| Change accent colour | **6 (1.6 s)** | 2 (0.2 s) |
| Switch light / dark | 1 (0.2 s) | 1 (0.2 s) |
| Set a wallpaper from a local image | 6 (2.3 s) | not possible |
| Find a saved website by keyword ("redd") | **7 (1.7 s)** | 2 (0.3 s) |
| Open "Reddit" with the keyboard only | 10 (1.6 s) | 13 (2.0 s) |
| Delete a website, then undo | 3 (1.1 s) | not possible (wall after 4 steps) |
| Export a backup and restore it into a fresh profile | 7 (3.3 s) | 8 (4.4 s) |
| First run to a personalised page (English UI, demo sites gone, 3 own sites, own accent) | 19 (5.8 s) | 32 (8.9 s) |

| Task (phone) | Promptab actions (time) | nightTab actions (time) |
| --- | --- | --- |
| Add 5 websites | 15 (3.9 s) | 40 (8.2 s) |
| Edit one website's name and URL | 9 (2.7 s) | 11 (2.3 s) |
| Move a website to another group | 3 (1.5 s) | 7 (1.8 s) |
| Create a group / folder | 4 (1.9 s) | 5 (1.1 s) |
| Reorder groups (move the second group first) | **7 (2.9 s)** | 3 (1.6 s) |
| Change accent colour | **6 (1.6 s)** | 2 (0.2 s) |
| Switch light / dark | 4 (1.8 s) | 4 (1.5 s) |
| Set a wallpaper from a local image | 6 (2.3 s) | not possible |
| Find a saved website by keyword ("redd") | **7 (1.8 s)** | 2 (0.3 s) |
| Delete a website, then undo | 3 (1.7 s) | not possible (wall after 4 steps) |
| Export a backup and restore it into a fresh profile | 7 (3.4 s) | 8 (4.0 s) |
| First run to a personalised page | 19 (5.8 s) | 32 (7.7 s) |

Bold marks where Promptab needs more actions. Opening a site by keyboard runs on desktop only.

## Cold load and repeat open (desktop, 5 runs each, median and range)

Each app's own files are served from one in-memory copy, so neither pays network. I checked this routing against direct loads and it adds no measurable time: Promptab took 277–289 ms routed and 283–299 ms direct, with 9 requests each. "Usable" is the later of first paint and the first website tile being hit-testable.

| | Promptab cold | nightTab cold | Promptab repeat open | nightTab repeat open |
| --- | --- | --- | --- | --- |
| First contentful paint | 148 ms (140–156) | 312 ms (312–324) | 232 ms (224–240) | 316 ms (308–352) |
| Tile hit-testable | 282 ms (277–290) | 292 ms (289–297) | 207 ms (202–214) | 286 ms (283–316) |
| **Usable tile** | **282 ms (277–290)** | **312 ms (312–324)** | **232 ms (224–240)** | **316 ms (308–352)** |
| JS transferred (raw / gzip) | 459 KB / 148 KB | 1,128 KB / 233 KB | | |
| Requests to other hosts | 0 | 0 | | |

Promptab is about 10% faster cold and 27% faster on repeat open, and the ranges do not overlap. Its early first paint on a cold load is a "Preparing your desktop…" loading screen. The tiles arrive about 140 ms later, after the first-run profile is written. nightTab's tiles are hit-testable about 20 ms before anything paints. In direct loads, its DOMContentLoaded lands at about 235 ms against Promptab's 115 ms. That points to its 1.1 MB of JS (inferred, not profiled).

## Phone audit (390×844, fresh profile)

| | Promptab | nightTab |
| --- | --- | --- |
| Horizontal overflow | none | none |
| Tap targets under 44 px | 8 of 18 | 23 of 31 |
| Website tiles fully above the fold | 8 of 8 | 4 of 8 |

Promptab's small targets are the settings handle (32×32), the search input (18 px tall inside a 56 px box) and the six onboarding buttons (30 px tall). nightTab's toolbar buttons are 48×30. Its count also includes edit-mode drag handles that are invisible but still take taps. Screenshots: [Promptab](shots/phone-promptab.jpg), [nightTab](shots/phone-nighttab.jpg).

## Where Promptab loses or only ties, ranked

1. **Finding a saved site by keyword: 7 actions vs 2.** Out of the box, typing in Promptab's search box filters nothing, and Enter goes to Google. Filtering is an opt-in toggle (`findBookmarks`, set by default only for nightTab imports, `src/core/nighttab/import.ts:305`). Path observed: settings handle → settings search → type "筛选" → "Filter websites as you type" toggle → close settings → `/` → type. nightTab: click the search box → type. Even with the toggle on, Enter does not open a single remaining match.
2. **Changing the accent colour: 6 actions vs 2.** nightTab keeps an accent swatch in its header toolbar, so it takes one click and a colour pick. Promptab: settings handle → settings search → type "强调色" → accent swatch → pick → close settings. Promptab's toolbar widget supports an `accent` action, but the default page has no toolbar showing it.
3. **Reordering groups: 7 actions vs 3, and a dead end first.** In the default folder display, "Move up" and "Move down" on every group menu are disabled ([shot](shots/promptab-group-menu-move-disabled.jpg)), and in an earlier bench run, dragging the folder tile onto the first tile did not reorder the groups. The working path: settings → search "分组" → "Show groups as heading blocks" toggle → close → right-click the heading → Move up. nightTab: Edit → "Move this group up" → Edit. The e2e test (`e2e/m3b-groups.spec.ts:111`) only covers the `sections` display.
4. **The first run is in Chinese on an English browser.** The extension creates a fresh profile from `defaults` with `language: 'zh-CN'` (`src/core/model.ts:54`, passed to `bootstrap` at `src/app/useSettings.ts:248`). Only the web build overrides it to English. With `navigator.language` set to `en-US`, the loading screen reads "Preparing your desktop…" and then the whole UI turns Chinese ([shot](shots/promptab-first-run-en-us-browser.jpg)). Switching costs 3 actions: Backup & Safety tab → Language dropdown → English. The language row is at the end of the third tab, and searching settings for "language" finds nothing while the UI is Chinese. Promptab still wins this task, 19 actions to 32, because adding a site takes 3 actions.
5. **Creating a group is hidden and slower on phone: 4 actions vs 5, but 1.9 s vs 1.1 s.** There is no visible "add group" control. It sits in the right-click or long-press menu on empty page space, and on a phone the only empty space the bench found was the 6 px left margin. nightTab shows "+ → New Group".
6. **Editing on phone: 9 actions vs 11, but 2.7 s vs 2.3 s.** Every Promptab tile action on phone starts with an 800 ms long-press, and nothing on screen says that it exists. nightTab's pencil button is visible.
7. **Light/dark on phone: 4 actions vs 4, a tie.** On desktop both take one key (`D` vs `Ctrl+Alt+D`). On phone both need settings → theme tab → Light → close.
8. **Backup and restore: 7 actions vs 8, near a tie.** Restoring in Promptab takes three steps after picking the file. The onboarding "Restore from backup" button opens settings rather than the file chooser. Then the preview card needs "Restore backup", and an overwrite dialog needs "Continue". nightTab needs one "Import" click after the pick.
9. **Opening a site by keyboard: 10 Tab presses vs 13.** Promptab wins, but only on tab order. `docs/features.md` still advertises "`1–9` opens sites", and that shortcut no longer exists (`src/app/App.tsx:122-128` handles only `/ a , d ?`).
10. **Phone tap targets.** Promptab has 8 targets under 44 px against nightTab's 23, so it does better. But its only visible way into settings on phone is the 32×32 edge handle. In one phone run, long-pressing the middle of a non-first group heading opened the page menu instead of the group menu. Pressing the group's name worked, so the bench presses the name.

Where Promptab clearly wins: adding sites (15 vs 40, because the name fills in from the URL and Enter saves), moving a site (3 vs 7), undo after delete (nightTab says "This can not be undone": [shot](shots/nighttab-remove-cannot-undo.jpg)), local-file wallpapers (nightTab takes only an image URL), and load time.

## nightTab features Promptab lacks entirely

- **UI languages.** nightTab ships 17 locales (bn, de, en_GB, en_US, es, fil, fr, gu, hi, id, it, ja, ms, pt, ru, uk, vi). Promptab has 2.
- **Copy backup to clipboard.** nightTab's Data → Backup has "Copy to clipboard". Promptab can paste a backup in but can only export to a file.
- **Accent picker on the page by default** (see gap 2). Promptab has the building block, but it is not on the default page.
- **Overscroll to unblur the background** and **scrollbar style (auto / thin / none)**. Promptab only reads these settings when importing from nightTab.

## What this does not measure

- **Discoverability.** Action counts assume the user knows the path. Right-click and long-press menus, the `D` key, settings search terms and the opt-in find toggle each cost a hunt that the counts do not show.
- **Native dialogs.** The OS colour picker and file chooser are counted as one pick each, not driven.
- **Real phones.** The phone runs are Chromium device emulation with synthetic touch, not iOS Safari or Android Chrome. Phone users get the web build, not the extension, so the phone numbers describe the extension page at phone size. The web build differs at least in its first-run language.
- **The installed extension.** The bench serves the extension build over `http://` with `vite preview`, without the `chrome-extension://` context or `chrome.storage`.
- **Network.** Both apps are served from memory. nightTab over GitHub Pages and Promptab from local disk would differ by network time, which says nothing about the apps.
- **Wall time.** It is dominated by the harness's fixed step pauses (see above). It is not a measure of app responsiveness.
