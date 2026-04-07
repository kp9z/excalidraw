## Why

When a user opens a file from Google Drive, a confirmation modal fires — "Loading from a file will replace your existing content" — even when Drive autosave has already persisted the current canvas. The warning is technically true but contextually wrong: it implies data loss when no data loss is possible. It creates friction on every Drive file switch.

## What Changes

- The `openConfirmModal` call in `handleDriveContentLoaded` is replaced with sync-state-aware logic:
  - **Skip modal** when `driveBackedFile !== null && driveSyncStatus === "saved"` — switch files silently
  - **Wait then switch** when `driveSyncStatus === "saving"` — poll until save completes, then load
  - **Show modified warning** when `driveSyncStatus === "out-of-sync"` — surface the real risk (unsaved Drive changes) with "Try saving again" and "Switch anyway" options
  - **Show original warning + Save to Drive action** when `driveBackedFile === null` — canvas was never saved to Drive; the risk is genuine. Add a "Save to Drive" button to the OverwriteConfirm modal actions alongside the existing export options
- A new `SaveToDrive` action is added to `OverwriteConfirmDialog.Actions` in `App.tsx`

## Capabilities

### New Capabilities

- `drive-open-confirm`: Smart confirmation gate when opening a Drive file — skips or adapts the overwrite modal based on current Drive sync state, and exposes a Save to Drive escape hatch when the canvas is unsaved

### Modified Capabilities

<!-- none — no existing spec-level requirements change -->

## Impact

- `excalidraw-app/components/JSONOpenDialog.tsx` — `handleDriveContentLoaded` logic replaced
- `excalidraw-app/App.tsx` — new `SaveToDrive` action added to `OverwriteConfirmDialog.Actions`
- `excalidraw-app/app-jotai.ts` — `driveBackedFileAtom`, `driveSyncStatusAtom` consumed (no changes)
- No new dependencies; no API changes; no breaking changes
