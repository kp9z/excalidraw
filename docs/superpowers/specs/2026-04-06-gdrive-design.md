# Google Drive Integration & Cloud Run Deployment

**Date:** 2026-04-06  
**Branch:** `feat/g-drive/superpowers`  
**Status:** Approved for implementation

---

## Overview

Add Google Drive save/load to this Excalidraw fork, then deploy to Google Cloud Run. Drive integration is optional — the app works exactly as today for users who never touch it. Multi-user: each visitor connects their own Google account via browser-only OAuth.

---

## Architecture

A `driveBackedFileAtom` Jotai atom holds `{ fileId, fileName } | null`. The existing auto-save loop checks this atom — when set, it routes through `GoogleDriveFileManager` instead of `LocalFileManager`. All other app behaviour is unchanged.

Two new modules in `excalidraw-app/`:

**`data/googleAuth.ts`** — `GoogleAuthService`

- PKCE OAuth 2.0 flow (browser-only, no backend)
- Scope: `drive.file` (user-visible files the app creates — users can see and manage their drawings in Drive)
- Tokens stored in `localStorage`; access token refreshed silently before expiry
- On revocation/401: clear tokens, re-prompt sign-in without losing local work

**`data/googleDrive.ts`** — `GoogleDriveFileManager`

- Implements the existing `FileManager` interface
- Calls Google Drive REST API v3 directly from the browser
- Files stored as `.excalidraw` JSON inside a user-visible folder named `Excalidraw` in the user's Drive root
- The `Excalidraw` folder is created on first save if it doesn't already exist; its ID is cached in memory for the session
- `save()`: PATCH file content; also writes to localStorage as cache
- `load()`: GET file content by ID

**`app-jotai.ts` additions:**

- `driveBackedFileAtom` — `{ fileId: string; fileName: string } | null` — persisted to `localStorage` so a Drive-backed file remains Drive-backed after page refresh
- `driveAuthAtom` — `{ accessToken: string; email: string } | null`
- `driveSyncStatusAtom` — `"idle" | "saving" | "saved" | "out-of-sync"`

---

## OAuth Flow

1. User clicks "Open from Drive" or "Save to Google Drive" in the UI
2. If already signed in, proceed directly to the Drive action
3. Otherwise: `GoogleAuthService` generates a PKCE code verifier + challenge, stores in `sessionStorage`, redirects to Google OAuth consent screen
4. Google redirects back with auth code; app exchanges code + verifier for access + refresh tokens, stores in `localStorage`
5. Drive action proceeds

On subsequent visits, the access token is refreshed silently using the stored refresh token. Users stay signed in across sessions without re-authenticating.

**Why `drive.file` scope:** Files are saved in a user-visible `Excalidraw` folder so users can browse, download, or share their drawings directly from Google Drive. `drive.file` limits the app to files it creates — the app cannot read or modify any other Drive content.

---

## Save to Drive Flow

**First save ("Save to Google Drive" card in the Save to… dialog):**

1. Auth if needed (OAuth flow above)
2. Find or create the `Excalidraw` folder in the user's Drive; create new file inside it named `{scene-title}.excalidraw` (fallback: `Untitled.excalidraw`)
3. Set `driveBackedFileAtom` with the new file ID and name
4. Set `driveSyncStatusAtom` to `"saved"`

**Auto-save (Drive-backed file):**

1. User makes changes — existing debounced auto-save triggers
2. Auto-save loop checks `driveBackedFileAtom`
3. If set: call `GoogleDriveFileManager.save()` → PATCH Drive file + write localStorage cache
4. If not set: call `LocalFileManager.save()` — existing behaviour, unchanged

**Scope:** Forward-looking only. Existing local drawings stay local. "Save to Google Drive" is the explicit opt-in — no migration prompts.

---

## Open from Drive Flow

1. User opens the "Open" modal, clicks "Open from Drive"
2. Auth if needed
3. Google Drive Picker API opens (native Google file picker UI)
4. User selects a `.excalidraw` file
5. `GoogleDriveFileManager.load()` fetches the file content
6. Scene loads; `driveBackedFileAtom` set with the selected file's ID and name
7. Auto-save from this point routes to Drive

---

## UI Changes

### Open modal (new)

`LoadScene` currently goes straight to the native file picker. Change it to set `openDialog: "openScene"`, rendering a new `JSONOpenDialog` (mirrors `JSONExportDialog`) with two cards:

| Card                   | Colour | Action                                  |
| ---------------------- | ------ | --------------------------------------- |
| Open file              | lime   | native file picker (existing behaviour) |
| Open from Google Drive | indigo | auth → Drive Picker → load              |

Cmd+O shortcut now opens the modal instead of the file picker directly.

### Save to… dialog (extended)

The existing `JSONExportDialog` receives a 4th card via `renderCustomUI` in `ExportOpts`:

| Card         | Colour | Action                              |
| ------------ | ------ | ----------------------------------- |
| Save to disk | lime   | existing                            |
| Share link   | pink   | existing                            |
| Excalidraw+  | orange | existing                            |
| Google Drive | indigo | auth → create Drive file → set atom |

### Status indicator

Small pill near the existing title bar. Only visible when a file is Drive-backed.

| State       | Display                          |
| ----------- | -------------------------------- |
| Saving      | "Saving to Drive…"               |
| Saved       | "Saved to Drive ✓"               |
| Out of sync | "Out of sync with Drive · Retry" |
| Offline     | "Offline — saved locally"        |

### Account state

No persistent UI chrome. When signed in, an "Account" section appears at the bottom of the main menu showing the user's email and a "Sign out of Drive" option.

---

## Error Handling

**Universal fallback rule:** Any Drive save failure → save locally, set `driveSyncStatusAtom` to `"out-of-sync"`.

This covers all failure cases (network offline, token expired, quota exceeded, file deleted externally). Under the hood each is handled specifically:

| Failure | Under-the-hood handling |
| --- | --- |
| Network offline | Detect via `navigator.onLine`; auto-retry when `online` event fires |
| Token expired | Refresh silently; retry the save |
| Refresh token revoked (401) | Clear tokens; prompt re-sign-in |
| Drive file deleted (404) | Create a new file; update `driveBackedFileAtom` with new ID |
| Quota exceeded | Show specific message in the "Out of sync" indicator |

**Tab close/refresh while out of sync:** `beforeunload` event shows browser warning: _"Your drawing hasn't synced to Google Drive. Changes are saved locally."_

**Retry:** The "Out of sync" status indicator includes a "Retry" button that manually triggers a Drive save attempt.

---

## Cloud Run Deployment

The app is a static Vite build served from a Docker container.

**Build & deploy pipeline:**

1. `yarn build:app` produces `excalidraw-app/build/`
2. Docker image built with nginx serving the build output
3. Image pushed to Google Artifact Registry
4. Cloud Run pulls and runs the image

**Environment variable** (build-time, passed as a Docker build arg):

- `VITE_APP_GOOGLE_CLIENT_ID` — OAuth Client ID from Google Cloud Console. Vite bakes this into the JS bundle at build time, so it must be provided during `docker build`, not at Cloud Run runtime.

**Google Cloud Console setup** (one-time):

- Create OAuth 2.0 Client ID (Web application type)
- Add the Cloud Run service URL as an authorised redirect URI
- Enable the Google Drive API and Google Picker API

The app handles all OAuth and Drive API calls client-side. No backend service required.

---

## Testing

All tests use Vitest (existing setup). Mock `fetch` for all Drive API calls — no real Google credentials needed in CI.

**Unit test targets:**

| Module | What to test |
| --- | --- |
| `googleAuth.ts` | PKCE code generation, token storage/retrieval, silent refresh, 401 clears tokens |
| `googleDrive.ts` | `save()` PATCHes Drive + writes localStorage cache; `load()` returns parsed scene; Drive failure sets `out-of-sync` and writes localStorage |
| Auto-save routing | `driveBackedFileAtom` set → `GoogleDriveFileManager.save()` called; atom null → `LocalFileManager.save()` called |
| Error fallback | Any Drive error → localStorage write + `driveSyncStatusAtom` = `"out-of-sync"` |
| `beforeunload` | Warning fires when `out-of-sync`; silent when `saved` |

**Not tested in CI:**

- OAuth redirect flow — browser redirect, tested manually
- Google Drive Picker UI — Google's code, not ours
- Cloud Run deployment — infrastructure

---

## Files to Create / Modify

| File | Change |
| --- | --- |
| `excalidraw-app/data/googleAuth.ts` | New — PKCE OAuth service |
| `excalidraw-app/data/googleDrive.ts` | New — Drive FileManager implementation |
| `excalidraw-app/components/GoogleDriveCard.tsx` | New — Drive card for both dialogs |
| `excalidraw-app/components/DriveStatusIndicator.tsx` | New — canvas status pill |
| `excalidraw-app/components/JSONOpenDialog.tsx` | New — Open card modal (mirrors JSONExportDialog) |
| `excalidraw-app/app-jotai.ts` | Add 3 new atoms |
| `excalidraw-app/App.tsx` | Wire up dialogs, status indicator, exportOpts |
| `excalidraw-app/components/AppMainMenu.tsx` | Add Account section when signed in |
| `packages/excalidraw/components/main-menu/DefaultItems.tsx` | Change LoadScene to open modal |
| `packages/excalidraw/locales/en.json` | Add Drive-related strings |
| `Dockerfile` | New — nginx + Vite build |
| `.env.production` | Add `VITE_APP_GOOGLE_CLIENT_ID` |
