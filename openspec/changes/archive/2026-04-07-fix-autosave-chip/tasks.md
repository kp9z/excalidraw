## 1. Redesign DriveStatusIndicator

- [x] 1.1 Remove `background`, `border`, and `borderRadius` from the wrapper div in `DriveStatusIndicator.tsx`
- [x] 1.2 Add an idle-state render path: when `driveFile` is set and `status === "idle"`, render a muted "Drive" label instead of returning null
- [x] 1.3 Update the `STATUS_LABELS` map so `idle` has a label (e.g., `"Drive"`) used only when a Drive file is present
- [x] 1.4 Change saving/saved state text color to a muted token (e.g., `var(--color-text-primary-muted)` or `var(--color-muted)`) — keep `var(--color-warning)` for out-of-sync only
- [ ] 1.5 Verify the indicator looks correct in both light and dark mode by visual inspection in the dev server

## 2. Update Tests

- [x] 2.1 Update `DriveStatusIndicator.test.tsx`: add a test asserting the idle state renders a label (not null) when `driveFile` is set
- [x] 2.2 Update any existing snapshot or assertion that expected `null` for idle state
- [x] 2.3 Run `yarn vitest run excalidraw-app/tests/DriveStatusIndicator.test.tsx` and confirm all tests pass
