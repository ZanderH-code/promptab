# Google Drive sync: OAuth client setup

Google Drive sync ships only in builds made with `VITE_GOOGLE_DRIVE_CLIENT_ID`: the extension
(`publish-chrome.yml`, `publish-edge.yml`) and the hosted web app (`.github/workflows/pages.yml`). Without it the
package is unchanged: no `identity` permission, no `https://www.googleapis.com/*` host, and no Drive section in
Settings.

## 1. Google Cloud project

In Google Cloud Console, create a project, enable the **Google Drive API**, and configure the OAuth consent screen
with the single scope `https://www.googleapis.com/auth/drive.appdata` (non-sensitive, so no security assessment).
Publish the app ("In production"); while it is in "Testing" only listed test users can sign in.

## 2. OAuth client

Create one OAuth client of type **Web application** and register every surface:

**Authorized redirect URIs** (extension sign-in returns here):

- Chrome Web Store: `https://aeiigkihjpgggiohlfcglacilnllmboi.chromiumapp.org/`
- Edge Add-ons: `https://<edge-extension-id>.chromiumapp.org/`
- Firefox: the value of `browser.identity.getRedirectURL()` for `promptab@zanderh-code.github.io`
  (`https://<hash>.extensions.allizom.org/`; print it from the add-on's console).
- Unpacked local builds have their own ID; add `https://<unpacked-id>.chromiumapp.org/` while testing.

**Authorized JavaScript origins and redirect URI for the web app:**

- Authorized JavaScript origin: `https://zanderh-code.github.io`
- Authorized redirect URI: `https://zanderh-code.github.io/promptab/app/` (exactly, including the trailing slash and
  no query string; `webRedirectUri()` in `src/platform/googleAuth.ts` returns the page's origin + pathname)
- For local web testing (`npm run preview:web`), also add origin `http://127.0.0.1:4174` and redirect URI
  `http://127.0.0.1:4174/promptab/app/`. Playwright's web tests use a placeholder client ID and fake Google, so they
  need no console registration.

The web app uses the OAuth 2.0 implicit grant (`response_type=token id_token`) through a full-page redirect, which
works on mobile Safari and Chrome. There is no client secret and no PKCE verifier; the token is read once from the
returned fragment, the `state` and ID-token claims are checked, and the fragment is removed from the address bar. A web
page cannot renew the token silently without navigating away, so when it expires Promptab shows one sign-in notice per
browser session and keeps a **Sign in with Google** button in Settings.

Signing in from an iOS home-screen bookmark in standalone display mode (added via Share → Add to Home Screen) is
**unverified**: Safari may keep the OAuth redirect in a separate browser context instead of returning to the
standalone page. If that happens, open the site in Safari itself, sign in there, and only then use the home-screen
shortcut. The same Google account and Drive app folder are shared, so the shortcut sees the synced copy.

## 3. Repository configuration

The client ID is public. Store it as the GitHub repository **variable** `GOOGLE_DRIVE_CLIENT_ID`.

- `publish-chrome.yml` and `publish-edge.yml` pass it to `npm run build` as `VITE_GOOGLE_DRIVE_CLIENT_ID`.
- `pages.yml` passes it to `npm run build:web`, so the hosted app gets the same client and the same Drive app folder
  as the extensions.
- For a local Firefox package, run `VITE_GOOGLE_DRIVE_CLIENT_ID=… npm run package:firefox`.
- For local web or extension builds, export the same variable before `npm run build:web` / `npm run build`.

## 4. What is stored in Drive

The hidden `appDataFolder` holds the whole collection:

- `promptab-state.json` — every profile split into sections (`meta`, `prefs`, `theme`, `background`, `layout`,
  `widgets`, `bookmarks`, `search`, `custom`), each with a modification time; the saved theme library; and deletion
  tombstones. The active profile is device-local and is not synced.
- `promptab-asset-<sha256>` — one file per uploaded wallpaper, video, font, or shortcut image, named by the SHA-256 of
  its bytes. Each file is uploaded once and downloaded only on devices that lack it.

AI API keys, Google tokens, and the local sync base never enter these files. Writes use the state file's newest copy
and clean up duplicates; deleting the cloud copy removes only `promptab-*` files.

## 5. Check it

Check the built manifest lists `identity`, then sign in once on Chrome, Edge, Firefox, and the web app. Confirm that a
change made in one browser appears in another after opening a new tab. On a first sign-in with an empty app folder the
data backs up automatically; with existing data, Settings shows the last-updated time and profile count and offers
**Restore from cloud** or **Back up to cloud**. After that, sync is automatic.
