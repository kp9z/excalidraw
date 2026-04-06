---
title: Drive Save/Load Bug Fixes
date: 2026-04-06
branch: feat/g-drive/superpowers
status: ready-for-implementation
issues-fixed: C1, C2, C3, C4, H1, H2, H3, H4, H5, H6
---

# Drive Save/Load Bug Fixes

Fix all Critical (C1–C4) and High (H1–H6) issues from `docs/data-sync-bug.md` in a single PR.
Medium issues (M1–M4) are deferred. No new abstractions beyond what each fix strictly requires.

---

## Scope

10 targeted fixes across 6 files:

| Fix | File |
|-----|------|
| H3 — fetch timeout | `data/googleDrive.ts` |
| H2 — refresh lock | `data/googleAuth.ts` |
| H5 — OAuth error forwarding | `data/googleAuth.ts` |
| C3 — cancel debounce on file pick | `components/DriveFilePicker.tsx` |
| C2 — atoms set after updateScene | `components/DriveFilePicker.tsx` + `JSONOpenDialog.tsx` |
| C4 — JSON validation on load | `components/DriveFilePicker.tsx` |
| C1 — retry with live content | `components/DriveStatusIndicator.tsx` + `App.tsx` |
| H4 — cancel debounce on sign-out | `components/AppMainMenu.tsx` + `App.tsx` |
| H1 — beforeUnload guards saving + pending | `App.tsx` |
| H6 — notify on silent file recreation | `App.tsx` |

---

## Fix Details

### H3 — Fetch timeout (`data/googleDrive.ts`)

Wrap `driveRequest()` with a 15-second `AbortController`. On abort, throw `"DRIVE_TIMEOUT"` so
the caller's catch sets status to `"out-of-sync"` instead of hanging forever.

```ts
async function driveRequest(url: string, options: RequestInit = {}): Promise<Response> {
  const token = await GoogleAuthService.getAccessToken();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    });
    if (res.status === 401) {
      GoogleAuthService.clearTokens();
      throw new Error("UNAUTHORIZED");
    }
    return res;
  } catch (err: any) {
    if (err.name === "AbortError") throw new Error("DRIVE_TIMEOUT");
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
```

---

### H2 — Singleton refresh promise (`data/googleAuth.ts`)

Module-level `_refreshPromise` variable ensures concurrent `getAccessToken()` calls share one
in-flight refresh instead of hammering the token endpoint.

```ts
let _refreshPromise: Promise<string> | null = null;

// inside GoogleAuthService:
async getAccessToken(): Promise<string> {
  if (!this.isTokenExpired()) return this.getStoredAuth()!.accessToken;
  if (!_refreshPromise) {
    _refreshPromise = this.refreshAccessToken().finally(() => {
      _refreshPromise = null;
    });
  }
  return _refreshPromise;
},
```

---

### H5 — OAuth error forwarding (`data/googleAuth.ts`)

`handleOAuthCallback()` currently ignores `?error` params from Google (e.g. user denies access).
Read the error first and post it back to the opener before falling through to the code path.

```ts
handleOAuthCallback(): void {
  if (!window.opener) return;
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  if (error) {
    window.opener.postMessage(
      { type: "gdrive-auth-error", error, description: params.get("error_description") },
      window.location.origin,
    );
    window.close();
    return;
  }
  const code = params.get("code");
  if (!code) return;
  window.opener.postMessage({ type: "gdrive-auth-code", code }, window.location.origin);
  window.close();
},
```

In `signIn()`'s `onMessage` handler, handle the new message type before the existing `gdrive-auth-code` check:

```ts
if (event.data?.type === "gdrive-auth-error") {
  window.removeEventListener("message", onMessage);
  clearInterval(pollTimer);
  popup?.close();
  reject(new Error(event.data.description ?? event.data.error ?? "Sign-in failed"));
  return;
}
```

---

### C3 + C2 + C4 — File pick fixes (`components/DriveFilePicker.tsx`)

**Props changes:**
- Add `cancelDriveSave: () => void` — called at the top of `handlePick` (C3)
- Change `onContentLoaded` signature: `(content: string, driveFile: { fileId: string; fileName: string }) => Promise<void>` — caller is now responsible for setting atoms (C2)

**`handlePick` new shape:**
```ts
const handlePick = async (file: DriveFile) => {
  cancelDriveSave();                              // C3: flush stale pending save
  setPicking(file.id);
  try {
    const content = await GoogleDriveManager.loadFile(file.id);

    // C4: basic JSON shape validation
    try {
      const parsed = JSON.parse(content);
      if (!parsed.elements && !parsed.type) throw new Error("invalid");
    } catch {
      onError("This file appears to be corrupted or is not a valid Excalidraw file.");
      return;
    }

    await onContentLoaded(content, { fileId: file.id, fileName: file.name }); // C2
    onClose();
  } catch (err: any) {
    onError(err.message);
  } finally {
    setPicking(null);
  }
};
```

---

### C2 — Atom updates after updateScene (`components/JSONOpenDialog.tsx`)

Update `handleDriveContentLoaded` signature to accept `(content: string, driveFile: DriveBackedFile)`.
Set atoms **only after** `updateScene()` completes successfully:

```ts
const handleDriveContentLoaded = async (
  content: string,
  driveFile: { fileId: string; fileName: string },
) => {
  let data: Awaited<ReturnType<typeof loadFromBlob>>;
  try {
    const blob = new Blob([content], { type: "application/json" });
    data = await loadFromBlob(blob, null, elements);
  } catch (err: any) {
    setDriveError(err.message);
    return;           // ← atoms NOT set; old file stays active
  }

  // confirm overwrite if needed (existing logic, unchanged)
  if (elements.length > 0 && !(await openConfirmModal({ ... }))) return;

  if (data.files) excalidrawAPI?.addFiles(Object.values(data.files));
  excalidrawAPI?.updateScene({ elements: data.elements, appState: data.appState as any, captureUpdate: CaptureUpdateAction.IMMEDIATELY });

  // ← only now, after scene is up
  appJotaiStore.set(driveBackedFileAtom, driveFile);
  appJotaiStore.set(driveSyncStatusAtom, "saved");
};
```

`JSONOpenDialog` also receives `cancelDriveSave: () => void` prop and threads it to `DriveFilePicker`.

---

### C1 — Retry with live scene content (`components/DriveStatusIndicator.tsx` + `App.tsx`)

**`DriveStatusIndicator`** receives a `getContent: () => string` prop. `handleRetry` calls it instead
of reading from `driveLastContentAtom`. The `driveLastContentAtom` import and usage are removed
from this component.

```ts
// DriveStatusIndicator.tsx
type Props = { getContent: () => string };

const handleRetry = async () => {
  const file = appJotaiStore.get(driveBackedFileAtom);
  if (!file) return;
  appJotaiStore.set(driveSyncStatusAtom, "saving");
  try {
    const content = getContent();    // live scene, not cached atom
    await GoogleDriveManager.updateFile(file.fileId, content);
    appJotaiStore.set(driveSyncStatusAtom, "saved");
  } catch {
    appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
  }
};
```

**`App.tsx`** creates a stable callback and passes it down:

```ts
const getContent = useCallback((): string => {
  if (!excalidrawAPI) return "";
  return serializeAsJSON(
    excalidrawAPI.getSceneElementsIncludingDeleted(),
    excalidrawAPI.getAppState(),
    excalidrawAPI.getFiles(),
    "local",
  );
}, [excalidrawAPI]);

// render:
<DriveStatusIndicator getContent={getContent} />
<JSONOpenDialog cancelDriveSave={() => driveSaveDebounced.cancel()} />
```

---

### H4 — Cancel debounce on sign-out (`components/AppMainMenu.tsx` + `App.tsx`)

`AppMainMenu` receives a `cancelDriveSave: () => void` prop. `handleSignOut` calls it **first**,
before any token or atom mutation, to prevent a post-sign-out debounce firing with a null file.

```ts
const handleSignOut = useCallback(() => {
  cancelDriveSave();                          // H4: flush before clearing state
  GoogleAuthService.signOut();
  appJotaiStore.set(driveBackedFileAtom, null);
  appJotaiStore.set(driveSyncStatusAtom, "idle");
  localStorage.removeItem(STORAGE_KEYS.GDRIVE_BACKED_FILE);
  props.refresh();
}, [cancelDriveSave, props]);
```

`App.tsx` passes `cancelDriveSave={() => driveSaveDebounced.cancel()}` to `<AppMainMenu>`.

---

### H1 — Expanded beforeUnload guard (`App.tsx`)

The current guard fires only on `"out-of-sync"`. Expand to cover `"saving"` (in-flight request)
and a pending debounce (user just typed, 2s hasn't elapsed yet).

Lodash's debounced function exposes `.pending()` which returns `true` if a call is scheduled but
hasn't fired yet. Use this to detect the pending-debounce case:

```ts
const handler = (event: BeforeUnloadEvent) => {
  const status = appJotaiStore.get(driveSyncStatusAtom);
  const hasDriveFile = !!appJotaiStore.get(driveBackedFileAtom);
  if (
    hasDriveFile &&
    (status === "out-of-sync" || status === "saving" || driveSaveDebounced.pending())
  ) {
    event.preventDefault();
    event.returnValue =
      "Your drawing hasn't synced to Google Drive. Changes are saved locally.";
  }
};
```

Note: `driveSaveDebounced` is captured in the `useEffect` closure; since it's a stable `useMemo`
reference it doesn't need to be in the deps array.

---

### H6 — Notify on silent file recreation (`App.tsx`)

When `FILE_NOT_FOUND` triggers silent auto-recovery (create new file), surface a message so the
user knows their original file is gone.

Use a `notifyRef` pattern to safely call `setErrorMessage` from inside the stable `useMemo`
debounce closure without adding it to the deps array:

```ts
const notifyRef = useRef<(msg: string) => void>(() => {});
// keep ref current on every render (setErrorMessage is stable but pattern is clean):
notifyRef.current = setErrorMessage;

// inside driveSaveDebounced, in the FILE_NOT_FOUND catch:
} catch {
  appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
  return;
}
// after successful createFile():
notifyRef.current(
  `Your Drive file "${driveFile.fileName}" was deleted externally. A new copy has been created.`
);
```

---

## Data flow after fixes

```
User edits → onChange → driveSaveDebounced (2s)
  │
  ├─ [file pick] cancelDriveSave() → load → validate → onContentLoaded(content, driveFile)
  │                                            └─ updateScene() succeeds → set atoms  (C2/C3/C4)
  │
  ├─ [sign-out] cancelDriveSave() → clearTokens → reset atoms  (H4)
  │
  └─ [debounce fires] updateFile()
       ├─ 401 → UNAUTHORIZED → out-of-sync
       ├─ 404 → FILE_NOT_FOUND → createFile → notify user → saved  (H6)
       ├─ timeout → DRIVE_TIMEOUT → out-of-sync  (H3)
       └─ ok → saved

Retry click → getContent() [live scene, not cached]  (C1)
           → updateFile() → saved | out-of-sync

Tab close → check: out-of-sync | saving | pending debounce → warn  (H1)

getAccessToken() → isExpired?
  ├─ no → return stored token
  └─ yes → _refreshPromise ?? refreshAccessToken()  (H2)
            └─ shared across concurrent callers

OAuth callback → ?error → postMessage(gdrive-auth-error) → signIn rejects with description  (H5)
              → ?code  → postMessage(gdrive-auth-code)  → signIn resolves
```

---

## Test coverage

Each fix should have a unit test or integration test in `excalidraw-app/tests/`:

- `googleAuth.test.ts` — H2: verify only one refresh fires when `getAccessToken()` called concurrently; H5: verify `handleOAuthCallback` posts error message on `?error` param
- `googleDrive.test.ts` — H3: verify `driveRequest` throws `DRIVE_TIMEOUT` after 15s; verify timeout clears even on success
- `DriveFilePicker.test.tsx` (new) — C3: verify `cancelDriveSave` called before load; C2: verify atoms not set until `onContentLoaded` resolves; C4: verify `onError` called on bad JSON
- `DriveStatusIndicator.test.tsx` (new) — C1: verify `getContent` called on retry, not cached atom
- `App.drive.test.tsx` (new or extend) — H1: verify beforeUnload fires on `"saving"` and `pending()`; H4: verify cancel called before signOut; H6: verify error message set on FILE_NOT_FOUND recovery

---

## What is not changing

- `driveLastContentAtom` — still set during save (other code may read it); just not used in retry
- Debounce interval (`GDRIVE_SAVE_DEBOUNCE_MS`) — unchanged
- `listFiles()` pagination (M1), folder ID caching (M3), multi-tab conflict detection (M4) — deferred
- Any UI changes beyond the retry button (already effectively guarded by status transition)
