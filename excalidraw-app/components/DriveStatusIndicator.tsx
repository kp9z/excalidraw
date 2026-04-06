import React from "react";
import { useAtomValue, driveBackedFileAtom, driveLastContentAtom, driveSyncStatusAtom, appJotaiStore } from "../app-jotai";
import type { DriveSyncStatus } from "../app-jotai";
import { GoogleDriveManager } from "../data/googleDrive";

const STATUS_LABELS: Record<DriveSyncStatus, string> = {
  idle: "",
  saving: "Saving to Drive…",
  saved: "Saved to Drive ✓",
  "out-of-sync": "Out of sync with Drive",
};

export const DriveStatusIndicator: React.FC = () => {
  const driveFile = useAtomValue(driveBackedFileAtom);
  const status = useAtomValue(driveSyncStatusAtom);

  const handleRetry = async () => {
    const file = appJotaiStore.get(driveBackedFileAtom);
    if (!file) return;
    appJotaiStore.set(driveSyncStatusAtom, "saving");
    try {
      const content = appJotaiStore.get(driveLastContentAtom);
      if (!content) {
        appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
        return;
      }
      await GoogleDriveManager.updateFile(file.fileId, content);
      appJotaiStore.set(driveSyncStatusAtom, "saved");
    } catch {
      appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
    }
  };

  if (!driveFile || status === "idle") {
    return null;
  }

  return (
    <div
      style={{
        position: "fixed",
        top: 12,
        right: 16,
        display: "flex",
        alignItems: "center",
        gap: 8,
        fontSize: 12,
        padding: "4px 10px",
        borderRadius: 6,
        background: "var(--color-surface-high)",
        border: "1px solid var(--color-border-outline-variant)",
        zIndex: 10,
      }}
    >
      <span
        style={{
          color:
            status === "out-of-sync"
              ? "var(--color-warning)"
              : status === "saved"
                ? "var(--color-success)"
                : "var(--color-muted)",
        }}
      >
        {STATUS_LABELS[status]}
      </span>
      {status === "out-of-sync" && (
        <button
          type="button"
          onClick={handleRetry}
          style={{
            fontSize: 11,
            cursor: "pointer",
            textDecoration: "underline",
            background: "none",
            border: "none",
            padding: 0,
            color: "var(--color-primary)",
          }}
        >
          Retry
        </button>
      )}
    </div>
  );
};
