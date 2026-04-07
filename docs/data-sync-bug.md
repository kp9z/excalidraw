# Drive Save/Load Edge Case Analysis

**Branch:** `feat/g-drive/superpowers`  
**Date:** 2026-04-06  
**Status:** Discovery — no fixes applied yet

A thorough read of the Google Drive integration across `App.tsx`, `app-jotai.ts`, `googleDrive.ts`, `googleAuth.ts`, and Drive UI components to surface data-loss risks, race conditions, and silent failures.

---

## Quick Reference

| ID | Severity | Issue | Files |
| --- | --- | --- | --- |
| C1 | Critical | Retry sends stale cached content, not current scene | `DriveStatusIndicator.tsx`, `App.tsx` |
| C2 | Critical | Status set to "saved" before scene update succeeds | `DriveFilePicker.tsx`, `JSONOpenDialog.tsx` |
| C3 | Critical | Stale debounce overwrites newly-picked Drive file | `DriveFilePicker.tsx`, `App.tsx` |
| C4 | Critical | No JSON validation when loading Drive file | `DriveFilePicker.tsx` |
| H1 | High | `beforeUnload` misses saves in-flight or pending | `App.tsx` |
| H2 | High | Concurrent token refreshes — thundering herd | `googleAuth.ts` |
| H3 | High | No fetch timeout — status stuck at "saving" forever | `googleDrive.ts`, `App.tsx` |
| H4 | High | Sign-out doesn't cancel pending debounced save | `AppMainMenu.tsx`, `App.tsx` |
| H5 | High | OAuth error params ignored in callback | `googleAuth.ts` |
| H6 | High | FILE_NOT_FOUND silently creates new file — no notification | `App.tsx` |
| M1 | Medium | `listFiles()` truncates at 100 files silently | `googleDrive.ts` |
| M2 | Medium | Retry button not disabled during retry — concurrent requests | `DriveStatusIndicator.tsx` |
| M3 | Medium | `getOrCreateFolder()` called on every operation — no cache | `googleDrive.ts` |
| M4 | Medium | Multi-tab last-write-wins — no conflict detection | `googleDrive.ts` |

---

## Critical Issues (C1–C4)

### C1 — Retry sends stale cached content, not current scene

**Files:** `excalidraw-app/components/DriveStatusIndicator.tsx` (~line 26–43), `excalidraw-app/App.tsx` (~line 791)

**Mechanism:** On every attempted save (`driveSaveDebounced`), the serialized JSON is written to `driveLastContentAtom`. When the user clicks Retry, `DriveStatusIndicator.handleRetry()` reads from that atom and sends it to `updateFile()`. If the user made further edits between the failed save and the retry click, those newer edits are silently discarded on Drive — the user sees "Saved" but Drive has old content.

**Repro:**

1. Open a Drive-backed file. Make edits (save starts).
2. Kill the network. Edits fail → status "out-of-sync".
3. Make more edits (these are now newer than the cached atom).
4. Restore network. Click Retry.
5. Drive now has step-1 content, not step-3 content.

**Fix:** Retry should serialize the current live scene state, not read from `driveLastContentAtom`. Requires passing the Excalidraw API ref (or a serialize callback) into `DriveStatusIndicator`, or replacing the atom with a stable ref/callback.

---

### C2 — `driveSyncStatusAtom` set to "saved" before scene update succeeds

**Files:** `excalidraw-app/components/DriveFilePicker.tsx` (~line 43–45), `excalidraw-app/components/JSONOpenDialog.tsx` (~line 95–132)

**Mechanism:** In `DriveFilePicker.handlePick()`:

1. `driveBackedFileAtom` is set to the new `{fileId, fileName}`.
2. `driveSyncStatusAtom` is immediately set to `"saved"`.
3. Then `onContentLoaded(content)` is called.

If `loadFromBlob()` or `excalidrawAPI.updateScene()` in `handleDriveContentLoaded` throws (corrupted JSON, element migration failure, etc.), the canvas never updates — but atoms already report `"saved"` pointing at the new file. Auto-save will then push the _old canvas content_ into the newly-pointed Drive file on the next edit.

**Fix:** Move the atom updates to _after_ `updateScene()` completes successfully, inside `handleDriveContentLoaded` in `JSONOpenDialog.tsx`. Pass `{fileId, fileName}` through the callback rather than setting atoms directly in `DriveFilePicker`.

---

### C3 — Stale debounced save overwrites newly-picked Drive file

**Files:** `excalidraw-app/components/DriveFilePicker.tsx` (~line 43), `excalidraw-app/App.tsx` (~line 777–819)

**Mechanism:** Auto-save is debounced 2 seconds (`GDRIVE_SAVE_DEBOUNCE_MS`). The sequence:

1. User has file A open and has been editing. A debounced save is pending.
2. User opens the file picker and picks file B.
3. `driveBackedFileAtom` is immediately updated to file B's ID.
4. Within 2 seconds, the pending debounced save fires — it calls `updateFile(fileBId, oldContentFromFileA)`.
5. File B on Drive is now overwritten with file A's content.

**Fix:** In `DriveFilePicker.handlePick()`, call `driveSaveDebounced.cancel()` (or flush it to file A's ID first) before updating `driveBackedFileAtom`. The cleanest approach: temporarily set `driveBackedFileAtom` to `null` while loading, then set it to file B only after `updateScene()` succeeds.

---

### C4 — No JSON validation when loading a Drive file

**Files:** `excalidraw-app/components/DriveFilePicker.tsx` (~line 41–45)

**Mechanism:** `GoogleDriveManager.loadFile()` returns raw text. That text is passed directly to `onContentLoaded()` without any shape check. If the file is corrupted, truncated, or not valid Excalidraw JSON, `loadFromBlob()` will throw and the user gets a generic error message with no indication of what went wrong.

**Fix:** Before calling `onContentLoaded`, attempt `JSON.parse(content)` and check for a top-level `elements` or `type` field. If invalid, show a specific error: "This file appears to be corrupted or is not a valid Excalidraw file."

---

## High Severity (H1–H6)

### H1 — `beforeUnload` warning misses saves in-flight and pending

**Files:** `excalidraw-app/App.tsx` (~line 841–845)

The unload guard checks `driveSyncStatusAtom === "out-of-sync"` only. Two blind spots:

- **Status is "saving"** (request is in-flight): closing the tab aborts the request silently.
- **Status is "saved" but debounce is pending** (user just typed, 2s hasn't elapsed): the queued save is cancelled and the edit is lost from Drive.

**Fix:** Expand the guard condition to also fire when status is `"saving"`. Add a `hasPendingDriveDebounce` boolean atom that `driveSaveDebounced` toggles true on schedule and false on flush/cancel.

---

### H2 — Concurrent token refreshes (thundering herd)

**Files:** `excalidraw-app/data/googleAuth.ts` (~line 92–97)

`getAccessToken()` checks expiry then calls `refreshAccessToken()` if needed. No lock. If multiple Drive requests (`updateFile`, `listFiles`, etc.) all find the token expired at the same moment, they all independently call `refreshAccessToken()` — sending multiple simultaneous POST requests to Google's token endpoint. The last response wins in localStorage; earlier writes are wasted.

**Fix:**

```ts
let refreshPromise: Promise<string> | null = null;

async getAccessToken(): Promise<string> {
  if (!this.isTokenExpired()) return this.getStoredAuth()!.accessToken;
  if (!refreshPromise) {
    refreshPromise = this.refreshAccessToken().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}
```

---

### H3 — No fetch timeout — status stuck at "saving" forever

**Files:** `excalidraw-app/data/googleDrive.ts` `driveRequest()` (~line 7–24), `excalidraw-app/App.tsx`

`driveRequest()` uses a plain `fetch()` with no `AbortController` and no timeout. On a hung network (connection established but no response), `updateFile()` awaits indefinitely. `driveSyncStatusAtom` stays at `"saving"` and the spinner never resolves. The user cannot retry.

**Fix:** Add an `AbortController` with a 15-second timeout in `driveRequest()`. Catch the abort error and re-throw as a timeout error so the outer catch in `driveSaveDebounced` sets status to `"out-of-sync"`.

---

### H4 — Sign-out doesn't cancel pending debounced save

**Files:** `excalidraw-app/components/AppMainMenu.tsx` sign-out handler, `excalidraw-app/App.tsx`

Sign-out order: `clearTokens()` → reset `driveBackedFileAtom` → reset `driveSyncStatusAtom`. But `driveSaveDebounced` may have a pending call. When it fires post-sign-out:

1. `driveBackedFileAtom` is null — save is a no-op in the happy path.
2. If the timing is bad and `driveBackedFileAtom` was cleared _after_ the debounce read it (rare but possible with concurrent state reads), `updateFile()` fires, fails with UNAUTHORIZED, and `driveSyncStatusAtom` gets set to `"out-of-sync"` even though the user is now signed out.

**Fix:** Sign-out handler should call `driveSaveDebounced.cancel()` as the first action before any atom or token mutation.

---

### H5 — OAuth `?error` param ignored in popup callback

**Files:** `excalidraw-app/data/googleAuth.ts` `handleOAuthCallback()` (~line 240–254)

When the user denies Google access, Google redirects to the callback URL with `?error=access_denied&error_description=...`. The current handler only reads `?code`. It finds nothing, posts nothing, and closes the popup. The opener's message listener eventually sees the popup closed and rejects with the generic "Sign-in cancelled" — losing the real reason.

**Fix:**

```ts
const error = params.get("error");
if (error) {
  window.opener?.postMessage(
    {
      type: "gdrive-auth-error",
      error,
      description: params.get("error_description"),
    },
    window.location.origin,
  );
  window.close();
  return;
}
```

Handle `gdrive-auth-error` in the `signIn()` message listener and surface the description to the user.

---

### H6 — FILE_NOT_FOUND auto-recovery creates new file silently

**Files:** `excalidraw-app/App.tsx` `driveSaveDebounced` (~line 796–810)

When `updateFile()` returns 404 (the Drive file was deleted by another device/user), the code automatically calls `createFile()` to create a new file under the same name, updates `driveBackedFileAtom` with the new ID, and sets status to `"saved"`. The user never finds out their original file (with all its Drive revision history) is gone and they're now writing to a brand-new file.

**Fix:** Toast or status banner: "Your Drive file was deleted. A new copy has been created: {fileName}". Ideally also offer a manual "Save to Drive" action to let the user choose a name/location instead of auto-recovering.

---

## Medium Issues (M1–M4)

### M1 — `listFiles()` silently truncates at ~100 files

**Files:** `excalidraw-app/data/googleDrive.ts` `listFiles()` (~line 129–143)

The Drive API returns at most 100 results per page by default. The current query does not pass `pageSize` or handle `nextPageToken`. Users with many Excalidraw files in Drive will see an incomplete picker with no indication that files are missing.

**Fix:** Add `pageSize=1000` to the query (Drive API maximum) or implement cursor-based pagination.

---

### M2 — Retry button not disabled during retry — concurrent requests

**Files:** `excalidraw-app/components/DriveStatusIndicator.tsx` (~line 26–43)

`handleRetry()` does not disable the button during the retry attempt. Multiple rapid clicks dispatch multiple overlapping `updateFile()` calls. Whichever resolves last determines the Drive content.

**Fix:** The status atom already transitions to `"saving"` at line ~31. Just add `disabled={status === "saving"}` to the Retry button.

---

### M3 — `getOrCreateFolder()` called on every Drive operation

**Files:** `excalidraw-app/data/googleDrive.ts` (~line 66, ~130)

Every `createFile()` and `listFiles()` call triggers a folder search via the Drive API. This is an extra round-trip on every save. It also means two concurrent calls could each independently create an "Excalidraw" folder if the first hasn't finished yet.

**Fix:** Cache the folder ID in a module-level variable after first successful fetch. Clear the cache in `GoogleAuthService.signOut()`.

---

### M4 — Multi-tab editing — last write wins, no conflict detection

**Files:** `excalidraw-app/data/googleDrive.ts` `updateFile()` (~line 101–116)

`updateFile()` uses an unconditional PATCH with no `If-Match` header. Two browser tabs editing the same Drive file will silently overwrite each other. The second save wins and the first tab's changes are permanently lost.

**Fix (pragmatic minimum):** Store the Drive file's `modifiedTime` when loaded (from `listFiles()` metadata). Before each `updateFile()`, fetch the file's current `modifiedTime` via the Drive metadata API. If it differs, show a conflict dialog: "Another device modified this file. Overwrite Drive with your version, or reload from Drive?" Full OT/CRDT is out of scope.

---

## Suggested Fix Order

Given the severity and effort profile above, the recommended sequence:

1. **C3** — Cancel pending debounce on file pick (tiny, highest data-loss risk)
2. **C2** — Move atom updates after `updateScene()` succeeds (tiny)
3. **H4** — Cancel debounce on sign-out (tiny)
4. **M2** — Disable retry button during save (one-liner)
5. **H5** — Pass OAuth error back to opener (small)
6. **H2** — Singleton refresh promise lock (small)
7. **H3** — Fetch timeout with AbortController (small)
8. **H1** — Expand beforeUnload guard (small)
9. **C1** — Retry with live scene content (medium — requires API ref threading)
10. **H6** — Toast on silent file recreation (small)
11. **C4** — JSON validation on load (small)
12. **M1** — Pagination fix (small)
13. **M3** — Cache folder ID (small)
14. **M4** — Conflict detection (large — separate feature)
