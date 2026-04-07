import React, { useEffect, useState } from "react";
import { Card } from "@excalidraw/excalidraw/components/Card";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { ToolButton } from "@excalidraw/excalidraw/components/ToolButton";
import { exportToFileIcon } from "@excalidraw/excalidraw/components/icons";
import {
  useExcalidrawSetAppState,
  useExcalidrawActionManager,
  useExcalidrawElements,
  useExcalidrawAPI,
} from "@excalidraw/excalidraw/components/App";
import { useUIAppState } from "@excalidraw/excalidraw/context/ui-appState";
import { actionLoadScene } from "@excalidraw/excalidraw/actions/actionExport";
import { t } from "@excalidraw/excalidraw/i18n";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { openConfirmModal } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState";
import Trans from "@excalidraw/excalidraw/components/Trans";
import { loadFromBlob } from "@excalidraw/excalidraw/data/blob";

import type { UIAppState } from "@excalidraw/excalidraw/types";

import {
  appJotaiStore,
  driveBackedFileAtom,
  driveSyncStatusAtom,
} from "../app-jotai";

import { GoogleAuthService } from "../data/googleAuth";

import { DriveFilePicker } from "./DriveFilePicker";

// Simple Google Drive icon (G mark)
const DriveIcon = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <path d="M10 2L3 14h4l3-5.5L13 14h4L10 2z" fill="#4285F4" />
    <path d="M3 14l4-7h6l4 7H3z" fill="#34A853" opacity=".5" />
  </svg>
);

type Props = {
  cancelDriveSave: () => void;
};

export const JSONOpenDialog: React.FC<Props> = ({ cancelDriveSave }) => {
  const appState = useUIAppState();
  const setAppState = useExcalidrawSetAppState();
  const actionManager = useExcalidrawActionManager();
  const excalidrawAPI = useExcalidrawAPI();
  const elements = useExcalidrawElements();

  const [showDrivePicker, setShowDrivePicker] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  useEffect(() => {
    if (appState.openDialog?.name !== "openScene") {
      setShowDrivePicker(false);
      setDriveError(null);
    }
  }, [appState.openDialog]);

  const handleClose = () => {
    setAppState({ openDialog: null });
    setShowDrivePicker(false);
    setDriveError(null);
  };

  const handleOpenDrive = async () => {
    const stored = GoogleAuthService.getStoredAuth();
    if (!stored || GoogleAuthService.isTokenExpired()) {
      try {
        await GoogleAuthService.signIn();
      } catch (err: any) {
        console.error("[Drive] signIn error:", err);
        if (err.message !== "Sign-in cancelled") {
          setDriveError(err.message);
        }
        return;
      }
    }
    setShowDrivePicker(true);
  };

  const handleOpenFile = async () => {
    if (
      elements.length > 0 &&
      !(await openConfirmModal({
        title: t("overwriteConfirm.modal.loadFromFile.title"),
        actionLabel: t("overwriteConfirm.modal.loadFromFile.button"),
        color: "warning",
        description: (
          <Trans
            i18nKey="overwriteConfirm.modal.loadFromFile.description"
            bold={(text) => <strong>{text}</strong>}
            br={() => <br />}
          />
        ),
      }))
    ) {
      return;
    }
    handleClose();
    actionManager.executeAction(actionLoadScene);
  };

  const handleDriveContentLoaded = async (
    content: string,
    driveFile: { fileId: string; fileName: string },
  ) => {
    let data: Awaited<ReturnType<typeof loadFromBlob>>;
    try {
      const blob = new Blob([content], { type: "application/json" });
      data = await loadFromBlob(blob, null, elements);
    } catch (err: any) {
      setDriveError(err.message);
      return;
    }

    // 2.1 Read drive state immediately after successful parse
    const currentDriveBackedFile = appJotaiStore.get(driveBackedFileAtom);
    let syncStatus = appJotaiStore.get(driveSyncStatusAtom);

    // 2.2 Wait for an in-flight save to resolve (poll every 100ms, cap 15s)
    if (syncStatus === "saving") {
      const timeout = 15_000;
      const interval = 100;
      let elapsed = 0;
      await new Promise<void>((resolve) => {
        const poll = setInterval(() => {
          elapsed += interval;
          const s = appJotaiStore.get(driveSyncStatusAtom);
          if (s !== "saving" || elapsed >= timeout) {
            clearInterval(poll);
            resolve();
          }
        }, interval);
      });
      syncStatus = appJotaiStore.get(driveSyncStatusAtom);
      if (syncStatus === "saving") {
        // timed out — treat as out-of-sync
        syncStatus = "out-of-sync";
      }
    }

    // 2.3 Skip modal when Drive has the latest content
    if (currentDriveBackedFile !== null && syncStatus === "saved") {
      // Fall through to scene update below — no modal needed
    } else if (elements.length > 0) {
      // 2.4 Modified warning for out-of-sync; 2.5 original warning when no Drive backing
      const description =
        syncStatus === "out-of-sync" ? (
          <>
            <strong>Your last changes couldn&apos;t be saved to Drive.</strong>
            {" "}
            <Trans
              i18nKey="overwriteConfirm.modal.loadFromFile.description"
              bold={(text) => <strong>{text}</strong>}
              br={() => <br />}
            />
          </>
        ) : (
          <Trans
            i18nKey="overwriteConfirm.modal.loadFromFile.description"
            bold={(text) => <strong>{text}</strong>}
            br={() => <br />}
          />
        );

      if (
        !(await openConfirmModal({
          title: t("overwriteConfirm.modal.loadFromFile.title"),
          actionLabel: t("overwriteConfirm.modal.loadFromFile.button"),
          color: "warning",
          description,
        }))
      ) {
        return;
      }
    }

    if (!excalidrawAPI) {
      setDriveError("Editor is not ready. Please try again.");
      return;
    }
    if (data.files && Object.keys(data.files).length > 0) {
      excalidrawAPI.addFiles(Object.values(data.files));
    }
    excalidrawAPI.updateScene({
      elements: data.elements,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      appState: data.appState as any,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });

    // C2: set atoms only after scene update succeeds
    appJotaiStore.set(driveBackedFileAtom, driveFile);
    appJotaiStore.set(driveSyncStatusAtom, "saved");
  };

  if (appState.openDialog?.name !== "openScene") {
    return null;
  }

  return (
    <Dialog onCloseRequest={handleClose} title={t("buttons.openScene")}>
      {showDrivePicker ? (
        <DriveFilePicker
          cancelDriveSave={cancelDriveSave}
          onContentLoaded={handleDriveContentLoaded}
          onClose={handleClose}
          onError={setDriveError}
        />
      ) : (
        <div className="ExportDialog ExportDialog--json">
          {driveError && (
            <p
              style={{
                color: "var(--color-danger)",
                padding: "0 16px 8px",
                fontSize: 13,
              }}
            >
              {driveError}
            </p>
          )}
          <div className="ExportDialog-cards">
            <Card color="lime">
              <div className="Card-icon">{exportToFileIcon}</div>
              <h2>{t("openDialog.file_title")}</h2>
              <div className="Card-details">{t("openDialog.file_details")}</div>
              <ToolButton
                className="Card-button"
                type="button"
                title={t("openDialog.file_button")}
                aria-label={t("openDialog.file_button")}
                showAriaLabel={true}
                onClick={handleOpenFile}
              />
            </Card>
            <Card color="primary">
              <div className="Card-icon">{DriveIcon}</div>
              <h2>{t("openDialog.drive_title")}</h2>
              <div className="Card-details">
                {t("openDialog.drive_details")}
              </div>
              <ToolButton
                className="Card-button"
                type="button"
                title={t("openDialog.drive_button")}
                aria-label={t("openDialog.drive_button")}
                showAriaLabel={true}
                onClick={handleOpenDrive}
              />
            </Card>
          </div>
        </div>
      )}
    </Dialog>
  );
};
