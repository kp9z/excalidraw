## Context

`DriveStatusIndicator` is a fixed-position chip rendered at `top: 12, right: 16` over the canvas. It uses a card treatment (background fill, border, 6px border-radius) and returns `null` when `status === "idle"`. The result: it looks like a browser extension badge rather than part of Excalidraw's chrome, and users get no passive confirmation that their canvas is Drive-backed.

The Excalidraw design language explicitly rejects chrome that competes visually with the canvas. The indicator should recede — visible enough to be informative, invisible enough to be ignorable.

## Goals / Non-Goals

**Goals:**
- Remove card/chip aesthetics (no background, no border box)
- Make the Drive-backed state passively visible at idle (users should know the file is synced without needing to watch for a transition)
- Reserve visual emphasis for the only actionable state: `out-of-sync`

**Non-Goals:**
- Redesigning the retry flow or Drive sync logic
- Moving the indicator to a different position in the layout
- Animating transitions between states

## Decisions

### D1: Remove the card container entirely

**Decision:** Strip `background`, `border`, and `borderRadius` from the wrapper. The indicator renders as plain text (+ icon) directly in the fixed-position slot — no visual container.

**Why:** A card signals "this is a UI widget." Plain text signals "this is a label." The label treatment matches how Excalidraw handles other status text (e.g., zoom percentage).

**Alternatives considered:**
- Reduce opacity of the card → still a card, still wrong shape
- Use a pill with very light background → better, but still a box; adds decision about light/dark mode contrast

### D2: Show a persistent idle indicator when Drive-backed

**Decision:** When `driveFile` is set and `status === "idle"`, render a small, muted Drive label (e.g., "Drive ✓" or a Drive icon) instead of returning `null`.

**Why:** "Can't see anything from it" — the current idle null-render means users never get passive confirmation. If the canvas is Drive-backed, that is always useful information. The idle state should communicate "all good, nothing to do" rather than silence.

**Alternatives considered:**
- Keep idle hidden, rely on transitions → same problem; users miss transient states
- Show only on hover → too hidden; the point is passive visibility

### D3: Muted palette for idle/saving/saved; warning only for out-of-sync

**Decision:** Use `var(--color-text-primary-muted)` (or equivalent low-emphasis token) for idle, saving, and saved states. Reserve `var(--color-warning)` for `out-of-sync` only.

**Why:** Three of the four states require no user action. Treating them with the same weight as the error state creates false urgency. Visual hierarchy should mirror interaction priority.

### D4: Keep inline styles (no CSS module migration)

**Decision:** Refactor within the existing inline-style pattern; do not migrate to a CSS module.

**Why:** Scope creep. This change is about correctness, not code hygiene. The CSS module migration is a separate concern.

## Risks / Trade-offs

- **Persistent idle label adds visual noise** → Mitigation: keep it low-contrast and very short (icon or 2–3 chars). It should be ignorable at a glance.
- **Dark mode legibility of muted text** → Mitigation: test against both canvas themes; use CSS variables already defined for muted/secondary text.

## Open Questions

- Should the idle label use a Google Drive icon (SVG) or text only? Icon is more compact but adds an asset dependency. Text ("Drive") is zero-dependency but slightly more verbose. **Lean toward text for now; swap to icon if available in the existing asset set.**
