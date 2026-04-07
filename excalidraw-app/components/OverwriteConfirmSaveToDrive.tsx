import React, { useState } from "react";

import {
  useExcalidrawAPI,
  useExcalidrawElements,
} from "@excalidraw/excalidraw/components/App";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { editorJotaiStore } from "@excalidraw/excalidraw/editor-jotai";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import { Action } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmActions";
import { overwriteConfirmStateAtom } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState";

import {
  appJotaiStore,
  driveBackedFileAtom,
  driveSyncStatusAtom,
  type DriveBackedFile,
} from "../app-jotai";
import { GoogleAuthService } from "../data/googleAuth";
import { GoogleDriveManager } from "../data/googleDrive";

export const SaveToDrive = () => {
  const { t } = useI18n();
  const excalidrawAPI = useExcalidrawAPI();
  const elements = useExcalidrawElements();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleClick = async () => {
    if (!excalidrawAPI) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const stored = GoogleAuthService.getStoredAuth();
      if (!stored || GoogleAuthService.isTokenExpired()) {
        await GoogleAuthService.signIn();
      }
      const appState = excalidrawAPI.getAppState();
      const files = excalidrawAPI.getFiles();
      const name = excalidrawAPI.getName() || "Untitled";
      const content = serializeAsJSON(elements, appState, files, "local");
      const fileName = `${name}.excalidraw`;
      const fileId = await GoogleDriveManager.createFile(fileName, content);
      const driveFile: DriveBackedFile = { fileId, fileName };
      appJotaiStore.set(driveBackedFileAtom, driveFile);
      appJotaiStore.set(driveSyncStatusAtom, "saved");

      // Close the overwrite confirm dialog by confirming (proceed with file load)
      const confirmState = editorJotaiStore.get(overwriteConfirmStateAtom);
      if (confirmState.active) {
        confirmState.onConfirm();
        editorJotaiStore.set(overwriteConfirmStateAtom, { active: false });
      }
    } catch (err: any) {
      if (err.message !== "Sign-in cancelled") {
        console.error("[Drive] SaveToDrive error:", err);
        setSaveError(
          err.message === "DRIVE_TIMEOUT"
            ? t("overwriteConfirm.action.saveToDrive.errorTimeout")
            : t("overwriteConfirm.action.saveToDrive.errorFailed"),
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Action
      title={t("overwriteConfirm.action.saveToDrive.title")}
      actionLabel={
        saving
          ? t("overwriteConfirm.action.saveToDrive.saving")
          : t("overwriteConfirm.action.saveToDrive.button")
      }
      onClick={handleClick}
    >
      {saveError ? (
        <span style={{ color: "var(--color-danger)" }}>{saveError}</span>
      ) : (
        t("overwriteConfirm.action.saveToDrive.description")
      )}
    </Action>
  );
};
