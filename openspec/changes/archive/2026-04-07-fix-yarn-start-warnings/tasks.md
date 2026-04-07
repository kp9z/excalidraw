## 1. Auto-fix Prettier Formatting

- [x] 1.1 Run `yarn fix` from the repo root to auto-fix all `prettier/prettier` and auto-fixable ESLint violations across the Google Drive files

## 2. Manual ESLint Fixes

- [x] 2.1 Remove unused `UIAppState` import from `excalidraw-app/components/JSONOpenDialog.tsx` line 20
- [x] 2.2 Add `href="#"` (or convert to `<button>`) on the mock `<a>` element in `excalidraw-app/tests/AppMainMenu.test.tsx` line 66 to fix `jsx-a11y/anchor-is-valid`

## 3. Verify

- [x] 3.1 Run `yarn start` and confirm zero `WARNING(ESLint)` lines in output
