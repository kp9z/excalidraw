## ADDED Requirements

### Requirement: Skip confirm modal when canvas is saved to Drive

When a user opens a file from Drive and the current canvas is already fully persisted to Drive (`driveBackedFile !== null` AND `driveSyncStatus === "saved"`), the system SHALL load the new file immediately without showing any confirmation modal.

#### Scenario: Open Drive file when canvas is saved

- **WHEN** user selects a file from the Drive picker
- **AND** `driveBackedFile` is not null
- **AND** `driveSyncStatus` is `"saved"`
- **THEN** the new file loads immediately without a confirmation modal

#### Scenario: Open Drive file when canvas is empty

- **WHEN** user selects a file from the Drive picker
- **AND** the canvas has no elements
- **THEN** the new file loads immediately without a confirmation modal

---

### Requirement: Wait for in-flight save before opening

When `driveSyncStatus === "saving"` at the moment a Drive file is selected, the system SHALL wait for the save to resolve before proceeding.

#### Scenario: Save completes successfully while waiting

- **WHEN** user selects a Drive file while a save is in flight
- **AND** the save completes with status `"saved"` within the timeout
- **THEN** the new file loads immediately after save completes, without a modal

#### Scenario: Save fails while waiting

- **WHEN** user selects a Drive file while a save is in flight
- **AND** the save completes with status `"out-of-sync"`
- **THEN** fall through to the out-of-sync warning flow

#### Scenario: Save times out while waiting

- **WHEN** user selects a Drive file while a save is in flight
- **AND** status does not resolve within 15 seconds
- **THEN** treat as `"out-of-sync"` and show the warning modal

---

### Requirement: Show modified warning when canvas has unsaved Drive changes

When `driveSyncStatus === "out-of-sync"` (last Drive save failed), the system SHALL show the confirmation modal with a description noting that Drive changes could not be saved.

#### Scenario: User confirms switch with out-of-sync canvas

- **WHEN** user selects a Drive file while `driveSyncStatus === "out-of-sync"`
- **AND** user clicks the confirm action in the modal
- **THEN** the new file loads, replacing canvas content

#### Scenario: User cancels switch with out-of-sync canvas

- **WHEN** user selects a Drive file while `driveSyncStatus === "out-of-sync"`
- **AND** user dismisses the modal
- **THEN** the canvas remains unchanged

---

### Requirement: Show warning with Save to Drive action when canvas has no Drive backing

When `driveBackedFile === null` (canvas was never saved to Drive) and the canvas has elements, the system SHALL show the existing overwrite confirmation modal AND include a "Save to Drive" action alongside the existing escape hatches.

#### Scenario: User saves to Drive from the confirm modal

- **WHEN** user selects a Drive file while `driveBackedFile === null`
- **AND** the canvas has elements
- **AND** user clicks "Save to Drive" in the modal actions
- **THEN** the current canvas is saved to Drive as a new file
- **AND** the modal closes
- **AND** the new Drive file is opened

#### Scenario: User confirms switch without saving

- **WHEN** user selects a Drive file while `driveBackedFile === null`
- **AND** the canvas has elements
- **AND** user clicks the primary confirm action
- **THEN** the new file loads, replacing canvas content without saving

#### Scenario: User dismisses modal without action

- **WHEN** user selects a Drive file while `driveBackedFile === null`
- **AND** user dismisses the modal
- **THEN** the canvas remains unchanged and Drive picker stays open
