# Promptab vs nightTab: everyday tasks

A rerunnable yardstick for "ten times nicer than nightTab". Each task runs from a fresh browser profile in both apps, through the shortest path a person would find in the visible UI. There is no storage seeding and no hidden API. Raw numbers, the exact click path of every run and failure reasons are in [`vs-nighttab.json`](vs-nighttab.json). The earlier run is kept in [`vs-nighttab.before.json`](vs-nighttab.before.json).

**Now:** run on 2026-12-08 against Promptab `origin/main` 9aceabe (0.30.1, extension build) plus PR #69 (`feat/group-reorder-phone` 26caa42, a fast-forward of main, not yet merged), with the browser locale `en-US`. The first-run task was also run with `zh-CN` ([`vs-nighttab.first-run-zh-CN.json`](vs-nighttab.first-run-zh-CN.json)). **Before:** the same bench on 2026-12-08 against `origin/main` 34cda6b, before #68 (find as you type, edge accent swatch), #69 (group reorder, phone group button) and #70 (first run in the browser language, one-click restore, copy backup).

Both runs used the hosted nightTab at `https://zombiefox.github.io/nightTab/` and headless Chromium 156 on an ARM Linux server. Desktop is 1440×900 with a mouse. Phone is 390×844 with touch, where right-click becomes a long-press.

## How to rerun

```sh
npx vite build --outDir /tmp/bench-dist && node scripts/build-brand-catalog.mjs /tmp/bench-dist
npx vite preview --outDir /tmp/bench-dist --host 127.0.0.1 --port 4182 --strictPort &
npm run bench:nighttab            # about 6 minutes; writes the JSON and shots/, prints the tables and misses
npm run bench:nighttab -- --only find,accent --viewport desktop --no-perf
BENCH_LOCALE=zh-CN npm run bench:nighttab -- --only first-run --no-perf --no-shots --out docs/bench/vs-nighttab.first-run-zh-CN.json
```

`BENCH_PROMPTAB_URL` points the bench at another port. Promptab's labels come from its own message dictionaries in both languages, so every task runs in either UI language. A full `zh-CN` run gives the same action count on every task. The bench drives the extension build served by `vite preview`, not the web build, because the extension is what store users install.

**Actions** count what a human must do. A click or tap is one. A typed string is one keyboard entry, and so is a single key or chord. A drag is one. An OS dialog pick (file chooser, colour picker) is one. Text that has to be replaced costs one more for select-all.

**Time** is the wall time of the scripted flow. The harness pauses 80–150 ms after each step and holds 800 ms per long-press, so time mostly tracks the action count. Differences under about a second are not app speed.

The bar is that Promptab never needs more actions than nightTab, with ties allowed only at 1 or 2 actions. The bench prints every task that misses it.

## Tasks

| Task (desktop) | Promptab before | Promptab now (time) | nightTab (time) |
| --- | --- | --- | --- |
| Add 5 websites | 15 | 15 (4.5 s) | 40 (10.9 s) |
| Edit one website's name and URL | 9 | 9 (2.2 s) | 11 (2.9 s) |
| Move a website to another group | 3 | 3 (0.7 s) | 7 (2.5 s) |
| Create a group / folder | 4 | 4 (1.4 s) | 5 (1.4 s) |
| Reorder groups (move the second group first) | 7 | 2 (0.4 s) | 3 (1.2 s) |
| Change accent colour | 6 | 2 (0.3 s) | 2 (0.3 s) |
| Switch light / dark | 1 | 1 (0.2 s) | 1 (0.2 s) |
| Set a wallpaper from a local image | 6 | 6 (2.4 s) | not possible |
| Find a saved website by keyword ("redd") | 7 | 2 (0.3 s) | 2 (0.4 s) |
| Open "Reddit" with the keyboard only | 10 | 11 (1.8 s) | 13 (2.1 s) |
| Delete a website, then undo | 3 | 3 (1.1 s) | not possible (wall after 4 steps) |
| Export a backup and restore it into a fresh profile | 7 | 5 (2.8 s) | 8 (4.9 s) |
| First run to a personalised page (UI in the browser's language, demo sites gone, 3 own sites, own accent) | 19 | 15 (5.0 s) | 32 (9.1 s) |

| Task (phone) | Promptab before | Promptab now (time) | nightTab (time) |
| --- | --- | --- | --- |
| Add 5 websites | 15 | 15 (4.2 s) | 40 (8.7 s) |
| Edit one website's name and URL | 9 | 9 (2.8 s) | 11 (2.5 s) |
| Move a website to another group | 3 | 3 (1.5 s) | 7 (1.9 s) |
| Create a group / folder | 4 | 4 (1.6 s) | 5 (1.2 s) |
| Reorder groups (move the second group first) | 7 | 2 (1.3 s) | 3 (1.2 s) |
| Change accent colour | 6 | 2 (0.3 s) | 2 (0.3 s) |
| Switch light / dark | 4 | **4 (1.9 s)** | 4 (1.7 s) |
| Set a wallpaper from a local image | 6 | 6 (2.4 s) | not possible |
| Find a saved website by keyword ("redd") | 7 | 2 (0.3 s) | 2 (0.4 s) |
| Delete a website, then undo | 3 | 3 (1.8 s) | not possible (wall after 4 steps) |
| Export a backup and restore it into a fresh profile | 7 | 5 (2.8 s) | 8 (4.1 s) |
| First run to a personalised page | 19 | 15 (5.0 s) | 32 (8.0 s) |

Bold marks the one task that misses the bar. Opening a site by keyboard runs on desktop only. With `zh-CN`, first run is also 15 actions against nightTab's 32 on both viewports, and the page ends in Chinese with no language switch.

What changed the counts:

- **Reorder groups, 7 → 2** (#69). Right-click the "Work" folder, then Move up. The folder display no longer needs the switch to heading blocks.
- **Accent, 6 → 2** (#68). The edge swatch under the settings handle takes one click and a colour pick.
- **Find, 7 → 2** (#68). Find as you type is on by default. Press `/` (tap the box on phone), then type.
- **Backup and restore, 7 → 5** (#70). The onboarding "Restore from backup" button now opens the file chooser, and Undo replaces the overwrite confirmation.
- **First run, 19 → 15** (#68, #70). The page opens in the browser's language, so the 3-action language switch is gone. The accent also comes from the edge swatch now, not a settings search.
- **Keyboard open, 10 → 11** (#68). The edge accent input is a new tab stop, the second after the settings handle, so Reddit now takes one more Tab. Promptab still wins, 11 to 13.

## Cold load and repeat open (desktop, 5 runs each, median and range)

Each app's own files are served from one in-memory copy, so neither pays network. "Usable" is the later of first paint and the first website tile being hit-testable.

| | Promptab cold | nightTab cold | Promptab repeat open | nightTab repeat open |
| --- | --- | --- | --- | --- |
| First contentful paint | 160 ms (156–168) | 388 ms (356–412) | 276 ms (256–320) | 384 ms (364–412) |
| Tile hit-testable | 318 ms (296–330) | 351 ms (332–377) | 238 ms (230–283) | 351 ms (338–383) |
| **Usable tile, now** | **318 ms (296–330)** | **388 ms (356–412)** | **276 ms (256–320)** | **384 ms (364–412)** |
| Usable tile, before | 282 ms (277–290) | 312 ms (312–324) | 232 ms (224–240) | 316 ms (308–352) |
| JS transferred (raw / gzip), now | 400 KB / 132 KB | 1,128 KB / 233 KB | | |
| JS transferred (raw / gzip), before | 459 KB / 148 KB | 1,128 KB / 233 KB | | |
| Requests to other hosts | 0 | 0 | | |

Promptab is about 18% faster cold and 28% faster on repeat open, and the ranges do not overlap. Both apps measured slower than in the before run: Promptab by 13% and nightTab by 24%. nightTab's code and bytes did not change between the runs, so the shared slowdown comes from the host (inferred: the server's load average was about 2.5 during this run, from other sessions). Compare the two apps within one run, not across runs. Promptab's startup JS fell by 59 KB because #65 (dead code) and #66 (zod/mini) landed between the runs.

## Phone audit (390×844, fresh profile)

| | Promptab before | Promptab now | nightTab |
| --- | --- | --- | --- |
| Horizontal overflow | none | none | none |
| Tap targets under 44 px | 8 of 18 | **0 of 17** | 23 of 31 |
| Website tiles fully above the fold | 8 of 8 | 8 of 8 | 4 of 8 |

Every Promptab target on the first-run phone page is at least 44×44. That covers the settings handle, the edge accent swatch, the search submit button, the group `⋯` button and the six onboarding buttons. The accent `<input type=color>` is 34×28 itself, but it is visually hidden inside a 44×44 label, and a tap lands on the label. nightTab's toolbar buttons are 48×30. Its count also includes edit-mode drag handles that are invisible but still take taps. Screenshots: [Promptab](shots/phone-promptab.jpg), [nightTab](shots/phone-nighttab.jpg).

## Where Promptab still loses or only ties

1. **Light/dark on phone: 4 actions vs 4, a tie above the floor.** On desktop both take one key (`D` vs `Ctrl+Alt+D`). On phone both need settings → Canvas & Widgets tab → Light → close. A theme toggle beside the edge accent swatch would make it 1.
2. **Slower on phone despite fewer actions: edit (2.8 s vs 2.5 s), create a group (1.6 s vs 1.2 s), reorder (1.3 s vs 1.2 s).** Each Promptab tile or folder action on phone starts with an 800 ms long-press. Creating a group now goes through the visible `⋯` button on the group heading, so the extra time there is harness pauses, not a hidden gesture.
3. **Opening a site by keyboard: one more Tab than before** (see above). It is still a win, 11 vs 13.

Where Promptab clearly wins: adding sites (15 vs 40, because the name fills in from the URL and Enter saves), moving a site (3 vs 7), reordering groups (2 vs 3), undo after delete (nightTab says "This can not be undone": [shot](shots/nighttab-remove-cannot-undo.jpg)), local-file wallpapers (nightTab takes only an image URL), backup and restore (5 vs 8), first run (15 vs 32), phone tap targets and load time. The group menu in the default folder display now offers Move up ([shot](shots/promptab-group-menu.jpg)), and a fresh `en-US` profile opens in English ([shot](shots/promptab-first-run.jpg)).

## nightTab features Promptab lacks entirely

- **UI languages.** nightTab ships 17 locales (bn, de, en_GB, en_US, es, fil, fr, gu, hi, id, it, ja, ms, pt, ru, uk, vi). Promptab has 2.
- **Overscroll to unblur the background** and **scrollbar style (auto / thin / none)**. Promptab only reads these settings when importing from nightTab.

Copying a backup to the clipboard (#70) and an accent picker on the page (#68) were on this list before and now ship.

## What this does not measure

- **PR #69 is not merged yet.** This run used a local build of its head, which fast-forwards `origin/main`. The reorder and phone group numbers depend on it landing unchanged.
- **Discoverability.** Action counts assume the user knows the path. Right-click and long-press menus, the `D` key, the `/` key, the unlabelled edge accent swatch and settings tabs each cost a hunt that the counts do not show.
- **Native dialogs.** The OS colour picker and file chooser are counted as one pick each, not driven.
- **Real phones.** The phone runs are Chromium device emulation with synthetic touch, not iOS Safari or Android Chrome. Phone users get the web build, not the extension, so the phone numbers describe the extension page at phone size.
- **The installed extension.** The bench serves the extension build over `http://` with `vite preview`, without the `chrome-extension://` context or `chrome.storage`.
- **Network.** Both apps are served from memory. nightTab over GitHub Pages and Promptab from local disk would differ by network time, which says nothing about the apps.
- **Wall time.** It is dominated by the harness's fixed step pauses (see above). It is not a measure of app responsiveness.
