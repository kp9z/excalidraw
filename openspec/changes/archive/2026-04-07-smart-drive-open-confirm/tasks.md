## 1. Save to Drive Action in OverwriteConfirm

- [x] 1.1 Create `SaveToDrive` component in `excalidraw-app/components/OverwriteConfirmSaveToDrive.tsx` following the `Action` pattern from `OverwriteConfirmActions.tsx` — renders title, description, and a "Save to Drive" button that triggers the existing new-file-save flow and closes the modal on success
- [x] 1.2 Register `SaveToDrive` in `App.tsx` inside the `OverwriteConfirmDialog.Actions` block (after `SaveToDisk`, before the `ExcalidrawPlus` action) — only render it when `driveBackedFile === null` (i.e. canvas has no Drive backing)

## 2. Smart Confirm Logic in JSONOpenDialog

- [x] 2.1 In `handleDriveContentLoaded` (`JSONOpenDialog.tsx`), read `driveBackedFileAtom` and `driveSyncStatusAtom` imperatively via `appJotaiStore.get()` immediately after the `loadFromBlob` call succeeds
- [x] 2.2 Implement the `"saving"` wait: poll `driveSyncStatusAtom` every 100ms until it resolves to `"saved"` or `"out-of-sync"`, capped at 15 000ms — if it times out, treat as `"out-of-sync"`
- [x] 2.3 Skip the confirm modal entirely when `driveBackedFile !== null && driveSyncStatus === "saved"` — proceed directly to `excalidrawAPI.updateScene()`
- [x] 2.4 Show the confirm modal with a modified description when `driveSyncStatus === "out-of-sync"` — use the existing `overwriteConfirm.modal.loadFromFile.*` strings but prepend a note: "Your last changes couldn't be saved to Drive."
- [x] 2.5 Show the original confirm modal (unchanged) when `driveBackedFile === null` — the `SaveToDrive` action added in task 1.2 will appear automatically via the `OverwriteConfirmDialog.Actions` slot

## 3. Tests

- [x] 3.1 Add unit tests for `handleDriveContentLoaded` covering all four state branches: `saved` (no modal), `saving→saved` (wait then load), `out-of-sync` (modal with modified description), `null` (original modal)
- [x] 3.2 Verify `SaveToDrive` action renders in `OverwriteConfirmDialog` when `driveBackedFile === null` and does not render when it is set
