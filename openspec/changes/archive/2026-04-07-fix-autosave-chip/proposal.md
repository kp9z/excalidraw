## Why

The `DriveStatusIndicator` is a polished UI card — rounded corners, background fill, border — that looks like a software product widget, not a whiteboard annotation. It clashes with Excalidraw's hand-drawn aesthetic. Worse, the indicator is invisible during `idle` state (the vast majority of time), giving users no passive confirmation that their canvas is Drive-backed.

## What Changes

- Remove the card/chip styling from `DriveStatusIndicator` (no background, no border, no rounded box)
- Replace with a minimal text + icon treatment that recedes into the UI chrome rather than floating on the canvas
- Add a persistent idle state so users can see the Drive connection at all times, not just during transitions
- Use muted, low-contrast presentation for idle/saved states; reserve emphasis for `out-of-sync` (the only actionable state)

## Capabilities

### New Capabilities

- `drive-status-indicator`: Visual design and behavior spec for the Drive sync status indicator — what it shows in each state, how it is styled, and where it lives in the UI hierarchy

### Modified Capabilities

<!-- none -->

## Impact

- `excalidraw-app/components/DriveStatusIndicator.tsx` — style and state-visibility changes
- `excalidraw-app/tests/DriveStatusIndicator.test.tsx` — test updates for idle-state rendering
- No API changes, no new dependencies
