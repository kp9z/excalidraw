# PLAN.md Review

---

## BLOCKERS

### 1. `beforeUnload` / `flushSave()` cannot reliably complete a network request

**Section:** "Files to Modify → App.tsx → beforeUnload (~line 653)"

The plan calls `DriveData.flushSave()` in `beforeUnload`. This triggers a `fetch()` to the Drive API — a multipart upload with auth headers. Browsers aggressively kill pending requests during page unload. `fetch()` with keepalive has a 64KB body limit (embedded images will exceed this). `navigator.sendBeacon()` only sends POST with no custom headers (no `Authorization: Bearer`), and doesn't support multipart.

**Why it matters:** Users will lose their last ~3 seconds of work on every tab close, refresh, and navigation. This is the primary save path — not an edge case.

**Resolution needed:** The plan must specify a reliable unload-save strategy. Options: (a) save to IndexedDB on unload and sync to Drive on next load, (b) reduce debounce window and accept small data loss, (c) use a Service Worker to complete the upload. Each has tradeoffs that need a decision.

---

### 2. No conflict detection for concurrent edits across devices/sessions

**Section:** "DriveData.ts — Main persistence class" and "Error Handling"

The plan describes a write-only sync: debounced save overwrites the Drive file. There is no mention of ETags, `modifiedTime` comparison, or any conflict detection. If a user edits the same file on two devices (or two tabs), the last save wins silently.

**Why it matters:** Drive's value proposition is cross-device access. Silent data loss on the primary cross-device use case will erode trust in the feature. The error handling table covers 401/403/404/429 — but not 412 (precondition failed) which is what Drive returns when you use ETags for optimistic concurrency.

**Resolution needed:** Add a conflict strategy. At minimum: store the `modifiedTime` or `ETag` from the last save/load, send `If-Match` header on update, handle 412 by prompting the user to overwrite or reload. Document the decision.

---

### 3. Ctrl+S interception mechanism is wrong

**Section:** "Files to Modify → App.tsx → Ctrl+S intercept"

The plan says to intercept Ctrl+S in App.tsx "when in Drive mode." But Ctrl+S is handled by `actionSaveToActiveFile` in `packages/excalidraw/actions/actionExport.tsx:300`, dispatched through the core action system. Its predicate requires `appState.fileHandle` (File System Access API handle). App.tsx has no direct Ctrl+S handler to intercept.

**Why it matters:** The plan's approach won't work as described. You'll either need to: (a) register a new action or override the existing one, (b) add a `keydown` listener at a higher priority in App.tsx that calls `preventDefault()`, or (c) set a synthetic `fileHandle`-like mechanism. Each has different implications for the save-to-disk flow.

**Resolution needed:** Specify the exact interception mechanism. Which approach? Where does the listener go? Does `actionSaveToActiveFile` still fire for non-Drive mode?

---

### 4. GIS script loading is specified in two contradictory ways

**Section:** "New Files → googleAuth.ts" and "Files to Modify → index.html"

`googleAuth.ts` says "Load GIS script dynamically (`accounts.google.com/gsi/client`)." `index.html` says "Add async script tags" for both GIS and gapi. These are contradictory — you either load them statically in HTML or dynamically in JS.

**Why it matters:** Static loading in `index.html` means every user pays the network cost on every page load, even if they never use Drive. Dynamic loading means the scripts aren't available when `googleAuth.ts` is first imported, requiring ready-state checks. The plan needs to pick one and handle the consequences.

**Resolution needed:** Choose one approach. If dynamic: specify the loader pattern (promise-based? callback? retry on failure?). If static: justify the perf cost for all users and add `async`/`defer` semantics.

---

## RISKS

### 5. File size with embedded images is unconstrained and underestimated

**Section:** "Key decisions made" ("Bundle images into one `.excalidraw` JSON file") and "Error Handling" (">10MB")

`serializeAsJSON(..., "local")` embeds images as base64 `DataURL` strings. Each image can be up to 4 MiB raw → ~5.3 MiB base64. Three images and you're at 16 MiB of JSON. The plan's 10MB threshold is arbitrary and easily exceeded in normal usage. Drive API has a 5 MB limit for simple uploads — multipart/resumable uploads are required above that.

**Why it matters:** The plan uses `fetch()` for uploads. Simple `fetch()` multipart uploads work but large payloads need resumable uploads (Drive's recommendation for >5MB). Without resumable uploads, large files will fail on slow connections with no resume capability.

**Resolution needed:** (a) Document the realistic size range with N images, (b) specify whether to use simple or resumable upload protocol, (c) decide if 10MB is the right cutoff or if you need to compress/strip images, (d) add the `uploadType=resumable` path for files over 5MB.

---

### 6. Multiple tabs open to the same Drive file will corrupt data

**Section:** Not addressed anywhere

The existing codebase has `syncData()` on `visibilityChange` (App.tsx:627-631) to sync between tabs via localStorage. There is no equivalent for Drive mode. Two tabs with `#drive=fileId` will both debounce-save independently, overwriting each other's changes with no merge.

**Why it matters:** Multi-tab is a common usage pattern (users open links in new tabs). Without tab coordination, data loss is likely and silent.

**Resolution needed:** Either (a) use a `BroadcastChannel` or localStorage-based leader election so only one tab saves to Drive, (b) detect multi-tab and warn the user, or (c) document this as a known limitation and disable Drive save in non-primary tabs.

---

### 7. Race condition: out-of-order saves from debounce + async network

**Section:** "DriveData.ts → DriveData.save()"

A 3s debounce fires save A. Before A completes (slow network), the user edits more, debounce fires save B. If B's `fetch()` completes before A's, the Drive file contains B's state. Then A completes and overwrites B's state with stale data.

**Why it matters:** This is a classic async debounce bug that causes silent data loss under normal conditions (slow or variable network latency).

**Resolution needed:** Specify that saves must be serialized — a new save cancels or queues behind the in-flight one. Or use a monotonic version counter and discard out-of-order completions. The plan's `DriveData.save()` description doesn't address this.

---

### 8. No automated tests for any of the new code

**Section:** "Verification"

The verification section lists only manual tests and regression checks (`yarn test:app`). There are zero unit or integration tests specified for: `googleAuth.ts` (token refresh logic, error paths), `driveApi.ts` (multipart upload construction, error mapping), `DriveData.ts` (debounce behavior, retry logic, state transitions), `driveState.ts` (atom derivations), URL parsing (`isDriveLink`, `getDriveLinkData`).

**Why it matters:** This is a persistence layer with complex async state (debounce, retry, offline, token refresh). Manual testing alone won't catch regressions. The plan adds 8 new files with no test coverage commitment.

**Resolution needed:** At minimum, specify unit tests for: (a) `isDriveLink`/`getDriveLinkData` parsing, (b) `DriveData` save serialization and debounce behavior (mockable), (c) `googleAuth` token refresh logic, (d) error mapping in `driveApi.ts`. Use the existing vitest setup.

---

### 9. Token stored in localStorage is exposed to XSS with no CSP in place

**Section:** "New Files → googleAuth.ts" ("Token stored in memory + localStorage")

The plan stores Google OAuth access tokens in localStorage. The app has no Content Security Policy configured (no CSP meta tag in `index.html`, no server headers). Any XSS vulnerability — including from third-party scripts like analytics — can read `localStorage` and exfiltrate the token.

**Why it matters:** The `drive.file` scope grants read/write access to all files the app created. A stolen token allows an attacker to read and overwrite the user's saved drawings.

**Resolution needed:** Either (a) don't persist the token in localStorage (re-prompt on refresh — GIS supports silent re-auth via `prompt: 'none'`), (b) add a CSP that restricts script sources, or (c) document the risk and accept it. The plan should state which approach and why.

---

### 10. `initializeScene` return type contract not addressed

**Section:** "Files to Modify → App.tsx → initializeScene (~line 216)"

`initializeScene` returns a union type:
```typescript
{ scene: ExcalidrawInitialDataState | null } & (
  | { isExternalScene: true; id: string; key: string }
  | { isExternalScene: false; id?: null; key?: null }
)
```
The `isExternalScene: true` branch requires `id` and `key` (used for collab room identification). The plan says to "add a `#drive=fileId` branch" but doesn't specify what `isExternalScene`, `id`, and `key` should be for Drive files.

**Why it matters:** Getting this wrong will either break the collab flow detection downstream or cause type errors. The Drive file ID is not a collab room ID.

**Resolution needed:** Specify the return shape for the Drive branch. Likely `isExternalScene: false` since it's not a collab scene, but this needs explicit confirmation.

---

### 11. OAuth popup blocked by browsers / user cancellation not handled

**Section:** "New Files → googleAuth.ts" and "Files to Modify → AppMainMenu.tsx"

`requestAccessToken()` triggers a Google sign-in popup. The plan doesn't address: (a) popup blockers (extremely common — most browsers block popups not triggered by direct user click), (b) user closing the popup without signing in, (c) user denying the OAuth consent screen. The menu item flow is: click menu → call `requestAccessToken()` → popup. If the popup is blocked, the promise hangs or rejects with no specified handling.

**Why it matters:** This is the first-time-use flow. If it fails silently, the user sees nothing happen and the feature appears broken.

**Resolution needed:** Specify error handling for popup-blocked, user-cancelled, and consent-denied scenarios. GIS provides error callbacks for these — the plan should map them to user-visible feedback (toast, status change).

---

### 12. Drive and collab interaction is underspecified

**Section:** "Key decisions made" ("Drive and live collab are independent")

The plan says they're "independent" and verification step 6 says "Drive file also saves for the owner." But `onChange` (App.tsx:678-728) currently only calls `LocalData.save()` when NOT collaborating — during collab, it calls `collabAPI.syncElements()` instead. The plan adds `DriveData.save()` "after the existing `LocalData.save()` call" — which means Drive save won't fire during collab.

**Why it matters:** Verification step 6 claims Drive saves during collab, but the implementation as described won't do that. Either the test is wrong or the wiring is wrong.

**Resolution needed:** Clarify: should Drive save during collab or not? If yes, `DriveData.save()` needs to be called unconditionally in `onChange`, not after the `LocalData.save()` branch. If no, remove verification step 6.

---

### 13. Hash-based state (`#drive=fileId`) pollutes browser history

**Section:** "Key decisions made" ("State persisted in URL hash") and "Files to Modify → AppMainMenu.tsx"

The menu item sets `window.location.hash = "drive={fileId}"`. Each assignment creates a new browser history entry. If a user opens 3 Drive files in a session, pressing Back doesn't go to the previous page — it cycles through `#drive=` hashes, triggering `onHashChange` and re-loading files from Drive each time.

**Why it matters:** Broken back-button behavior is a UX regression that affects every Drive user on every session.

**Resolution needed:** Use `history.replaceState()` instead of direct hash assignment when switching Drive files. Only use `pushState` for the initial transition from no-hash to Drive mode, if at all.

---

### 14. `revokeAccess()` has no call site and no disconnect UX

**Section:** "New Files → googleAuth.ts"

`googleAuth.ts` exposes `revokeAccess()` but no UI element invokes it. There's no "Disconnect Google Drive" menu item, no way to clear the stored token, and no sign-out flow.

**Why it matters:** Users on shared computers need to disconnect. GDPR/privacy expectations require a way to revoke access. Google's OAuth guidelines require a disconnect mechanism.

**Resolution needed:** Add a menu item or settings entry that calls `revokeAccess()`, clears the localStorage token, clears drive atoms, and removes the URL hash.

---

## MINOR

### 15. `SAVE_TO_DRIVE_TIMEOUT` defined in two places

**Section:** "New Files → driveConstants.ts" and "Files to Modify → app_constants.ts"

`driveConstants.ts` defines `SAVE_TO_DRIVE_TIMEOUT = 3000`. `app_constants.ts` also adds `SAVE_TO_DRIVE_TIMEOUT = 3000`. Pick one location.

**Resolution:** Define it only in `driveConstants.ts`. Remove it from `app_constants.ts` changes.

---

### 16. Custom MIME type may not work with Google Picker filter

**Section:** "New Files → drivePicker.ts" and "driveConstants.ts"

The plan uses `application/vnd.excalidraw+json` as the MIME type and says the Picker will be "filtered to `.excalidraw` files." Google Picker's MIME type filter works on Drive-recognized types. A custom unregistered MIME type may not be indexed by Drive, causing the Picker to show zero results. Drive typically stores unknown MIME types as `application/octet-stream`.

**Resolution needed:** Verify that Drive preserves custom MIME types on upload. If not, filter by file extension in the Picker (`.excalidraw`) using `google.picker.ViewGroup` with a search query, or use a Drive `appProperties` field for identification.

---

### 17. `driveUserAtom` is defined but never populated

**Section:** "New Files → driveState.ts"

`driveUserAtom: { email, name, picture } | null` is declared. No code path in the plan sets it. `googleAuth.ts` handles tokens, not user profile info. Fetching the profile requires a separate Google People API call or `userinfo` endpoint — neither is mentioned.

**Resolution:** Either add a `fetchUserProfile()` call after successful auth, or remove the atom if no UI needs it.

---

### 18. No loading state during initial Drive file load

**Section:** "Files to Modify → App.tsx → initializeScene"

When loading `#drive=fileId`, the plan calls `DriveData.load(fileId)` which is a network request. During this time, the canvas is empty or showing stale localStorage data. The existing `initializeScene` has no loading indicator — it resolves the promise and then renders.

**Resolution:** Set a loading state (e.g., `appState.isLoading` or a drive-specific atom) before the fetch, and clear it after. Show a spinner or skeleton. Otherwise users see an empty canvas flicker before content appears.

---

### 19. `getDriveLinkData` regex doesn't validate fileId format

**Section:** "Files to Modify → data/index.ts"

Pattern: `#drive=([a-zA-Z0-9_-]+)`. Google Drive file IDs are typically 28-44 characters. The regex accepts any length ≥ 1. Compare with `getCollaborationLinkData` which validates key length (exactly 22 chars, line 141).

**Resolution:** Add a minimum length check (e.g., ≥ 20 characters) to reject obviously invalid IDs early, matching the validation pattern already established by collab links.
