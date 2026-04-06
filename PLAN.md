# Google Drive Save/Load for Excalidraw

## Context

Users currently have no cloud storage option besides Excalidraw+ and Firebase-backed collab links. This feature adds Google Drive as an opt-in personal storage backend, allowing users to save drawings to their Drive and load them back — including across devices and sessions. The feature is entirely additive: existing localStorage auto-save and Firebase collab continue unchanged.

**Key decisions made:**
- Bundle images into one `.excalidraw` JSON file (via existing `serializeAsJSON`)
- Hybrid save: fast local auto-save (unchanged) + debounced Drive sync (3s idle)
- In-app only (no "Open with" from Drive UI)
- Drive and live collab are independent
- Opt-in via menu, no upfront login
- State persisted in URL hash (`#drive=fileId`)
- Graceful offline fallback to localStorage

---

## New Files

All new code lives in `excalidraw-app/gdrive/`:

### 1. `driveConstants.ts` — Constants
- `SAVE_TO_DRIVE_TIMEOUT = 3000` (3s debounce)
- `EXCALIDRAW_MIME_TYPE = "application/vnd.excalidraw+json"`
- `DRIVE_API_BASE`, `DRIVE_API_META` URLs
- `DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"`

### 2. `googleAuth.ts` — OAuth via Google Identity Services
- Load GIS script dynamically (`accounts.google.com/gsi/client`)
- `initializeGIS()` — create token client using `VITE_APP_GOOGLE_CLIENT_ID`
- `requestAccessToken(): Promise<string>` — returns valid token, prompts sign-in if needed
- `revokeAccess()`, `isSignedIn()`, `getAuthHeaders()`
- Token stored in memory + localStorage for persistence across refreshes
- Auto-refresh: check `expiresAt - 5min` before each API call

### 3. `driveApi.ts` — Drive REST API v3 via `fetch()`
- `createDriveFile(name, content, token): Promise<{fileId}>` — multipart upload
- `updateDriveFile(fileId, content, token): Promise<void>` — PATCH media upload
- `loadDriveFile(fileId, token): Promise<string>` — GET alt=media
- `getDriveFileMetadata(fileId, token): Promise<{name, modifiedTime}>`
- No `gapi` client library — just `fetch()` for minimal bundle impact

### 4. `drivePicker.ts` — Google Picker API
- Load `gapi` script dynamically, then `gapi.load('picker')`
- `showDrivePicker(token): Promise<string | null>` — shows picker filtered to `.excalidraw` files, returns file ID or null
- Uses `VITE_APP_GOOGLE_API_KEY` for Picker API key

### 5. `DriveData.ts` — Main persistence class (mirrors `LocalData`)
- `DriveData.save(elements, appState, files)` — debounced (3s), calls `serializeAsJSON()` then `updateDriveFile()`
  - No-op when `driveFileIdAtom` is null (not in Drive mode)
  - Sets `driveSyncStatusAtom` through lifecycle: `saving` → `saved` / `error` / `offline`
  - On network error: registers `window.addEventListener("online", retryPendingSave)`
  - On 401: calls `requestAccessToken()` and retries once
- `DriveData.flushSave()` — force immediate save (for unload, Ctrl+S)
- `DriveData.load(fileId): Promise<ImportedDataState>` — fetches file, parses JSON
- `DriveData.createNew(elements, appState, files, name?): Promise<string>` — creates new file, returns fileId

**Reuses:** `serializeAsJSON` from `packages/excalidraw/data/json.ts` with type `"local"` (includes base64 image data)

### 6. `driveState.ts` — Jotai atoms
```
driveFileIdAtom: string | null
driveFileNameAtom: string | null
driveSyncStatusAtom: "idle" | "saving" | "saved" | "error" | "offline"
driveLastSavedAtom: number | null
driveUserAtom: { email, name, picture } | null
isDriveModeAtom: derived (driveFileIdAtom !== null)
```

### 7. `DriveStatusIndicator.tsx` + `DriveStatusIndicator.scss` — Status UI
- Renders in `renderTopRightUI`, only visible when `isDriveModeAtom` is true
- States: cloud icon "Saved to Drive" / spinner "Saving..." / check "Saved" / warning "Offline" / error "Save failed" (clickable retry)
- Includes small manual save button that calls `DriveData.flushSave()`

### 8. `DriveFilePicker.tsx` — React wrapper for Google Picker dialog
- Wraps `showDrivePicker()` in a React-friendly callback

---

## Files to Modify

### `excalidraw-app/App.tsx`
**`initializeScene` (~line 216):** Add a `#drive=fileId` branch before the existing `jsonBackendMatch` check:
- Parse drive link data
- Call `DriveData.load(fileId)`, set `driveFileIdAtom`
- Return restored scene with files (images are embedded in JSON)
- On failure: fall back to localStorage, show toast, clear hash

**`onHashChange` (~line 533):** Add Drive link detection before existing logic:
- If `isDriveLink(url)`: load from Drive, update scene, set atom

**`onChange` (~line 678):** Add `DriveData.save(elements, appState, files)` after the existing `LocalData.save()` call

**`onUnload` (~line 619):** Add `DriveData.flushSave()` alongside `LocalData.flushSave()`

**`visibilityChange` (~line 623):** Add `DriveData.flushSave()` on blur/hidden

**`beforeUnload` (~line 653):** Check `DriveData` for pending changes

**`renderTopRightUI` (~line 955):** Add `<DriveStatusIndicator />` inside `.excalidraw-ui-top-right` div

**Ctrl+S intercept:** When in Drive mode, intercept save-to-disk and call `DriveData.flushSave()` instead

### `excalidraw-app/data/index.ts`
Add alongside existing `isCollaborationLink` / `getCollaborationLinkData` (~line 131):
```
isDriveLink(link: string): boolean
getDriveLinkData(link: string): { fileId: string } | null
```
Pattern: `#drive=([a-zA-Z0-9_-]+)`

### `excalidraw-app/components/AppMainMenu.tsx`
Add two items after `SaveToActiveFile` (~line 29):
- **"Save to Google Drive"**: If already connected (`driveFileIdAtom`), flush save. Otherwise, create new file via `DriveData.createNew()`, set atom, update URL hash.
- **"Open from Google Drive"**: Call `requestAccessToken()` → `showDrivePicker()` → set `window.location.hash = "drive={fileId}"`

### `excalidraw-app/app_constants.ts`
Add:
- `SAVE_TO_DRIVE_TIMEOUT = 3000`
- `STORAGE_KEYS.LOCAL_STORAGE_DRIVE_TOKEN: "excalidraw-drive-token"`

### `excalidraw-app/index.html`
Add async script tags:
- `https://accounts.google.com/gsi/client`
- `https://apis.google.com/js/api.js`

### `excalidraw-app/vite-env.d.ts`
Add env var types: `VITE_APP_GOOGLE_CLIENT_ID`, `VITE_APP_GOOGLE_API_KEY`

---

## Error Handling

| Scenario | Response |
|----------|----------|
| Network offline | Status → "offline", localStorage saves continue, retry on `online` event |
| Token expired (401) | Re-request token, retry once |
| File not found (404) | Clear drive atom, remove hash, show toast, work locally |
| Quota exceeded (403) | Show toast "Drive storage full", save locally |
| Rate limit (429) | Exponential backoff, max 3 retries |
| Oversized file (>10MB) | Show error toast suggesting image reduction |

---

## Dependencies

**No npm packages needed.** All Google interactions via:
- GIS script (external, async loaded) for OAuth
- `fetch()` for Drive REST API v3
- `gapi.load('picker')` (external, async loaded) for file picker

**Environment variables (new):**
- `VITE_APP_GOOGLE_CLIENT_ID` — OAuth client ID from Google Cloud Console
- `VITE_APP_GOOGLE_API_KEY` — API key restricted to Picker API + Drive API

---

## Implementation Order

1. **Foundation**: `driveConstants.ts`, `driveState.ts`, `googleAuth.ts`, `driveApi.ts`, env types, script tags
2. **Save flow**: `DriveData.ts`, wire into `onChange`/`onUnload`/`visibilityChange` in App.tsx
3. **Load + routing**: `isDriveLink`/`getDriveLinkData` in data/index.ts, wire into `initializeScene`/`onHashChange`
4. **UI**: `DriveStatusIndicator`, `DriveFilePicker`, menu items in AppMainMenu, Ctrl+S intercept
5. **Resilience**: offline detection, reconnect retry, token refresh, error toasts, beforeUnload guard

---

## Verification

1. **Manual test — save new file**: Open app → draw something → Menu → "Save to Google Drive" → Google sign-in popup → file created → URL updates to `#drive=fileId` → status shows "Saved"
2. **Manual test — auto-save**: Continue drawing → wait 3s idle → status shows "Saving..." → "Saved"
3. **Manual test — load file**: Open app → Menu → "Open from Google Drive" → Picker shows → select file → drawing loads
4. **Manual test — refresh persistence**: With `#drive=fileId` in URL → refresh page → drawing reloads from Drive
5. **Manual test — offline**: Disconnect network → draw → status shows "Offline" → reconnect → status shows "Saving..." → "Saved"
6. **Manual test — collab independence**: Open Drive file → Start live session → collaborators join → changes sync via WebSocket → Drive file also saves for the owner
7. **Type check**: `yarn test:typecheck`
8. **Tests**: `yarn test:app` (ensure no regressions)
