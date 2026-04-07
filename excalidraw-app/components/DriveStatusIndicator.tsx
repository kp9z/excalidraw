import React from "react";

import {
  useAtomValue,
  driveBackedFileAtom,
  driveSyncStatusAtom,
  appJotaiStore,
} from "../app-jotai";

import { GoogleDriveManager } from "../data/googleDrive";

import type { DriveSyncStatus } from "../app-jotai";

const STATUS_LABELS: Record<DriveSyncStatus, string> = {
  idle: "",
  saving: "Saving to Drive…",
  saved: "Saved to Drive ✓",
  "out-of-sync": "Out of sync with Drive",
};

type Props = {
  getContent: () => string;
};

export const DriveStatusIndicator: React.FC<Props> = ({ getContent }) => {
  const driveFile = useAtomValue(driveBackedFileAtom);
  const status = useAtomValue(driveSyncStatusAtom);

  const handleRetry = async () => {
    const file = appJotaiStore.get(driveBackedFileAtom);
    if (!file) {
      return;
    }
    appJotaiStore.set(driveSyncStatusAtom, "saving");
    try {
      const content = getContent(); // C1: serialize live scene, not stale atom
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
