## Context

The Google Drive integration branch (`feat/g-drive/openspec`) introduced several new files in `excalidraw-app/`. These files were written without running the project's formatter/linter (`yarn fix`), resulting in ~59 ESLint warnings on `yarn start`. All warnings are in `excalidraw-app/` — no warnings exist in the core packages.

## Goals / Non-Goals

**Goals:**

- Zero ESLint warnings on `yarn start`
- No behavior changes — purely cosmetic/quality fixes

**Non-Goals:**

- Fixing pre-existing warnings in `packages/` (there are none)
- Upgrading TypeScript or browserslist (separate concerns)
- Changing ESLint rule configuration

## Decisions

**Use `yarn fix` as the primary fix tool**

The vast majority of warnings are `prettier/prettier` formatting violations (trailing commas, line-length wrapping, brace-body spacing). Running `yarn fix` applies Prettier and ESLint auto-fixes in one pass, rather than editing each file manually. This is the project's established pattern.

**Manually fix the two non-auto-fixable warnings:**

1. `@typescript-eslint/no-unused-vars` in `JSONOpenDialog.tsx` — delete the unused `UIAppState` import line
2. `jsx-a11y/anchor-is-valid` in `AppMainMenu.test.tsx` — the mock `<a>` element needs an `href` attribute

## Risks / Trade-offs

- `yarn fix` may reformat lines not flagged as warnings, producing a slightly larger diff — acceptable since these are new files and formatting is deterministic
- No risk to runtime behavior; all changes are whitespace/formatting or dead-code removal
