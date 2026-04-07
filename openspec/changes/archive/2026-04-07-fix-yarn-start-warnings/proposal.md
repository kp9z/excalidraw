## Why

Running `yarn start` emits ~59 ESLint warnings, all from new Google Drive integration files added to `excalidraw-app/`. These warnings create noise that can mask real issues and should be cleared before the branch is merged.

## What Changes

- Fix all `prettier/prettier` formatting violations across Google Drive files
- Remove unused `UIAppState` import in `JSONOpenDialog.tsx`
- Fix `jsx-a11y/anchor-is-valid` violation in `AppMainMenu.test.tsx`

## Capabilities

### New Capabilities

_(none — this is a code quality cleanup, no new capabilities)_

### Modified Capabilities

_(none — no spec-level behavior changes)_

## Impact

Affected files (all in `excalidraw-app/`):

- `App.tsx`
- `components/JSONOpenDialog.tsx`
- `components/OverwriteConfirmSaveToDrive.tsx`
- `data/googleAuth.ts`
- `tests/AppMainMenu.test.tsx`
- `tests/DriveFilePicker.test.tsx`
