## Context

The `OverwriteConfirmDialog` was designed for a world without Drive autosave. It fires whenever a file load would replace canvas content, using a generic warning with escape hatches (Export to Image, Save to Disk). Since we added Drive autosave, the warning is misleading when the canvas is already persisted — it implies data loss that cannot happen.

The sync state is already tracked precisely in `driveSyncStatusAtom` (`"idle" | "saving" | "saved" | "out-of-sync"`) and `driveBackedFileAtom` (null when no Drive file is linked). The fix is to read this state at the moment of the Drive open and branch accordingly.

## Goals / Non-Goals

**Goals:**

- Eliminate the false-alarm modal when Drive has the latest content (`status === "saved"`)
- Preserve the warning when data loss is actually possible (`driveBackedFile === null` or `out-of-sync`)
- Add a Save to Drive escape hatch in the modal for the `null` case — matching the existing `SaveToDisk` / `ExportToImage` action pattern
- Handle the `"saving"` in-flight case gracefully (wait, then proceed)

**Non-Goals:**

- Changing the modal for local file opens (`handleOpenFile`) — that path has no Drive backup and the warning is still valid
- Modifying the `OverwriteConfirmDialog` itself or its state machine
- Adding i18n strings for the `out-of-sync` variant in this change (use the existing `loadFromFile` strings with a note appended)

## Decisions

### D1: Read atoms imperatively inside the handler, not via hooks

`handleDriveContentLoaded` is an async callback — not a render path. Reading `driveBackedFileAtom` and `driveSyncStatusAtom` via `appJotaiStore.get()` is the right pattern here (same as the existing save logic in `App.tsx`). No hook refactor needed.

_Alternative considered_: Pass sync state as props into `JSONOpenDialog`. Rejected — it creates prop drilling and stale-closure risk in the async callback.

### D2: Wait for `"saving"` by polling the atom

When status is `"saving"`, the save is in flight (up to 15s timeout). Rather than showing a spinner UI or blocking the picker, poll `driveSyncStatusAtom` with a short interval until it resolves to `"saved"` or `"out-of-sync"`, then branch. Cap the wait at the Drive request timeout (15s) to avoid hanging indefinitely.

_Alternative considered_: Subscribe to the atom with `appJotaiStore.sub()`. Viable but more complex for a one-shot wait; polling with `setTimeout` is simpler and the interval is short.

### D3: Add `SaveToDrive` as an `OverwriteConfirmDialog.Action` in `App.tsx`

The `OverwriteConfirmDialog.Actions` slot in `App.tsx` (lines 1242–1260) is the right place. A new `SaveToDrive` component follows the exact same pattern as `SaveToDisk` and `ExportToImage` in `OverwriteConfirmActions.tsx` — but lives in `excalidraw-app/` since it depends on Drive-specific logic not available in the core `packages/excalidraw/` library.

The component triggers the existing "Save new file to Drive" flow (same as `AppMainMenu`'s Save to Drive button) and closes the confirm dialog on success.

_Alternative considered_: Adding `SaveToDrive` to `OverwriteConfirmActions.tsx` in the core package. Rejected — Drive is app-layer concern; core package has no Drive dependency.

### D4: `out-of-sync` reuses the existing modal with a note

Rather than building a bespoke dialog for `out-of-sync`, pass a modified description to `openConfirmModal` that explains the real situation: "Your last changes couldn't be saved to Drive." The existing confirm/cancel flow covers "Switch anyway" / cancel. A "Try saving again" button is out of scope for this change — that's a separate retry UX.

## Risks / Trade-offs

- **Race condition in `"saving"` wait**: If the save completes between the status read and the poll start, we enter the poll unnecessarily but resolve on the first tick. Harmless.
- **Poll adds ~100ms latency in the `"saving"` path**: Acceptable — the user just clicked a file in the picker; a brief wait is expected.
- **`SaveToDrive` in the OverwriteConfirm modal is only shown when `driveBackedFile === null`**: Users who have never used Drive won't see it at all. This is intentional — we don't want to advertise Drive to users who haven't opted in.
