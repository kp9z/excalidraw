## ADDED Requirements

### Requirement: Idle state is visible when Drive-backed
When a canvas is linked to a Drive file and no sync operation is in progress, the indicator SHALL render a muted label confirming the Drive connection. It SHALL NOT return null or be hidden.

#### Scenario: Idle Drive-backed canvas shows indicator
- **WHEN** `driveFile` is set and `status` is `"idle"`
- **THEN** a muted label (e.g., "Drive") is rendered in the indicator's fixed position

#### Scenario: Non-Drive canvas shows nothing
- **WHEN** `driveFile` is null
- **THEN** the indicator renders nothing (null)

### Requirement: Indicator has no card/chip container
The indicator SHALL render without a background fill, border, or box-shadow. It SHALL appear as plain text (and optionally an icon) with no surrounding container shape.

#### Scenario: Saving state renders without card
- **WHEN** `status` is `"saving"`
- **THEN** the label text is rendered with no background, border, or border-radius on a wrapper element

#### Scenario: Saved state renders without card
- **WHEN** `status` is `"saved"`
- **THEN** the label text is rendered with no background, border, or border-radius on a wrapper element

### Requirement: Only out-of-sync state uses warning emphasis
Idle, saving, and saved states SHALL use a muted/low-emphasis color. The `out-of-sync` state SHALL use `var(--color-warning)` to distinguish it as the only actionable state.

#### Scenario: Saving uses muted color
- **WHEN** `status` is `"saving"`
- **THEN** the label color is a muted/secondary text token, not a warning or success color

#### Scenario: Saved uses muted color
- **WHEN** `status` is `"saved"`
- **THEN** the label color is a muted/secondary text token

#### Scenario: Out-of-sync uses warning color
- **WHEN** `status` is `"out-of-sync"`
- **THEN** the label color is `var(--color-warning)`

### Requirement: Out-of-sync retry action remains accessible
When `status` is `"out-of-sync"`, the indicator SHALL continue to render a Retry control that triggers a manual save attempt.

#### Scenario: Retry button present when out-of-sync
- **WHEN** `status` is `"out-of-sync"`
- **THEN** a Retry button is rendered alongside the out-of-sync label
