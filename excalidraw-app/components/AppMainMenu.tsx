import {
  loginIcon,
  ExcalLogo,
  eyeIcon,
} from "@excalidraw/excalidraw/components/icons";
import { MainMenu } from "@excalidraw/excalidraw/index";
import {
  useExcalidrawAPI,
  serializeAsJSON,
  loadFromBlob,
  CaptureUpdateAction,
} from "@excalidraw/excalidraw";
import { openConfirmModal } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState";
import React from "react";

import { isDevEnv } from "@excalidraw/common";

import type { Theme } from "@excalidraw/element/types";

import { LanguageList } from "../app-language/LanguageList";
import { isExcalidrawPlusSignedUser } from "../app_constants";
import {
  useAtom,
  googleDriveSessionAtom,
  googleDriveFileAtom,
} from "../app-jotai";
import {
  authorize,
  saveToDrive,
  openFromDrive,
  disconnect,
  DRIVE_LS_KEYS,
} from "../data/googleDrive";

import { saveDebugState } from "./DebugCanvas";

function formatRelativeTime(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) {
    return "just now";
  }
  if (diffMin === 1) {
    return "1 min ago";
  }
  if (diffMin < 60) {
    return `${diffMin} min ago`;
  }
  const diffHour = Math.floor(diffMin / 60);
  return diffHour === 1 ? "1 hour ago" : `${diffHour} hours ago`;
}

export const AppMainMenu: React.FC<{
  onCollabDialogOpen: () => any;
  isCollaborating: boolean;
  isCollabEnabled: boolean;
  theme: Theme | "system";
  setTheme: (theme: Theme | "system") => void;
  refresh: () => void;
}> = React.memo((props) => {
  const excalidrawAPI = useExcalidrawAPI();
  const [driveSession, setDriveSession] = useAtom(googleDriveSessionAtom);
  const [driveFile, setDriveFile] = useAtom(googleDriveFileAtom);

  const handleSaveToDrive = () => {
    void (async () => {
      if (!navigator.onLine) {
        excalidrawAPI?.setToast({
          message: "Offline — Drive is unavailable",
          closable: true,
        });
        return;
      }

      try {
        if (!driveSession) {
          const session = await authorize();
          setDriveSession(session);
        }

        const elements = excalidrawAPI!.getSceneElements();
        const appState = excalidrawAPI!.getAppState();
        const files = excalidrawAPI!.getFiles();
        const content = serializeAsJSON(elements, appState, files, "local");

        const storedFileId =
          localStorage.getItem(DRIVE_LS_KEYS.FILE_ID) ?? undefined;
        const storedFileName =
          localStorage.getItem(DRIVE_LS_KEYS.FILE_NAME) ?? undefined;

        const result = await saveToDrive(
          content,
          storedFileId,
          storedFileName ?? "Untitled.excalidraw",
        );

        const lastSaved = new Date();
        setDriveFile({
          fileId: result.fileId,
          fileName: result.fileName,
          lastSaved,
        });
        localStorage.setItem(DRIVE_LS_KEYS.FILE_ID, result.fileId);
        localStorage.setItem(DRIVE_LS_KEYS.FILE_NAME, result.fileName);
        localStorage.setItem(
          DRIVE_LS_KEYS.LAST_SAVED,
          lastSaved.toISOString(),
        );

        excalidrawAPI?.setToast({
          message: result.wasRecovered
            ? `Drive file was deleted externally. Saved as new file: ${result.fileName}`
            : `Saved to Drive: ${result.fileName}`,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Unknown error saving to Drive";
        excalidrawAPI?.setToast({ message, closable: true });
      }
    })();
  };

  const handleOpenFromDrive = () => {
    void (async () => {
      if (!navigator.onLine) {
        excalidrawAPI?.setToast({
          message: "Offline — Drive is unavailable",
          closable: true,
        });
        return;
      }

      const storedFileId = localStorage.getItem(DRIVE_LS_KEYS.FILE_ID);
      const storedFileName = localStorage.getItem(DRIVE_LS_KEYS.FILE_NAME);

      if (!storedFileId || !storedFileName) {
        excalidrawAPI?.setToast({
          message: "No Drive file associated — save to Drive first",
          closable: true,
        });
        return;
      }

      try {
        const elements = excalidrawAPI?.getSceneElements() ?? [];
        if (elements.length > 0) {
          const confirmed = await openConfirmModal({
            title: "Open from Drive",
            description:
              "Opening a file from Drive will replace your current canvas. Continue?",
            actionLabel: "Open",
            color: "warning",
          });
          if (!confirmed) {
            return;
          }
        }

        if (!driveSession) {
          const session = await authorize();
          setDriveSession(session);
        }

        const content = await openFromDrive(storedFileId);

        const blob = new Blob([content], { type: "application/json" });
        const appState = excalidrawAPI!.getAppState();
        const currentElements = excalidrawAPI!.getSceneElements();
        const loaded = await loadFromBlob(blob, appState, currentElements);

        if (loaded.files && Object.keys(loaded.files).length > 0) {
          excalidrawAPI!.addFiles(Object.values(loaded.files));
        }
        excalidrawAPI!.updateScene({
          elements: loaded.elements,
          appState: loaded.appState,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });

        const lastSaved = new Date();
        setDriveFile({
          fileId: storedFileId,
          fileName: storedFileName,
          lastSaved,
        });
        localStorage.setItem(DRIVE_LS_KEYS.LAST_SAVED, lastSaved.toISOString());

        excalidrawAPI?.setToast({ message: `Opened: ${storedFileName}` });
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : "Unknown error opening from Drive";
        excalidrawAPI?.setToast({ message, closable: true });
      }
    })();
  };

  const handleDisconnectDrive = () => {
    disconnect();
    setDriveSession(null);
    setDriveFile(null);
    excalidrawAPI?.setToast({ message: "Disconnected from Google Drive" });
  };

  const saveToDriveLabel = driveFile
    ? `Save to Drive · ${formatRelativeTime(driveFile.lastSaved)}`
    : "Save to Drive";

  return (
    <MainMenu>
      <MainMenu.DefaultItems.LoadScene />
      <MainMenu.DefaultItems.SaveToActiveFile />
      <MainMenu.DefaultItems.Export />
      <MainMenu.DefaultItems.SaveAsImage />
      <MainMenu.Item onSelect={handleSaveToDrive}>
        {saveToDriveLabel}
      </MainMenu.Item>
      <MainMenu.Item onSelect={handleOpenFromDrive}>
        Open from Drive
      </MainMenu.Item>
      {driveSession && (
        <MainMenu.Item onSelect={handleDisconnectDrive}>
          Disconnect Drive
        </MainMenu.Item>
      )}
      {props.isCollabEnabled && (
        <MainMenu.DefaultItems.LiveCollaborationTrigger
          isCollaborating={props.isCollaborating}
          onSelect={() => props.onCollabDialogOpen()}
        />
      )}
      <MainMenu.DefaultItems.CommandPalette className="highlighted" />
      <MainMenu.DefaultItems.SearchMenu />
      <MainMenu.DefaultItems.Help />
      <MainMenu.DefaultItems.ClearCanvas />
      <MainMenu.Separator />
      <MainMenu.ItemLink
        icon={ExcalLogo}
        href={`${
          import.meta.env.VITE_APP_PLUS_LP
        }/plus?utm_source=excalidraw&utm_medium=app&utm_content=hamburger`}
        className=""
      >
        Excalidraw+
      </MainMenu.ItemLink>
      <MainMenu.DefaultItems.Socials />
      <MainMenu.ItemLink
        icon={loginIcon}
        href={`${import.meta.env.VITE_APP_PLUS_APP}${
          isExcalidrawPlusSignedUser ? "" : "/sign-up"
        }?utm_source=signin&utm_medium=app&utm_content=hamburger`}
        className="highlighted"
      >
        {isExcalidrawPlusSignedUser ? "Sign in" : "Sign up"}
      </MainMenu.ItemLink>
      {isDevEnv() && (
        <MainMenu.Item
          icon={eyeIcon}
          onSelect={() => {
            if (window.visualDebug) {
              delete window.visualDebug;
              saveDebugState({ enabled: false });
            } else {
              window.visualDebug = { data: [] };
              saveDebugState({ enabled: true });
            }
            props?.refresh();
          }}
        >
          Visual Debug
        </MainMenu.Item>
      )}
      <MainMenu.Separator />
      <MainMenu.DefaultItems.Preferences />
      <MainMenu.DefaultItems.ToggleTheme
        allowSystemTheme
        theme={props.theme}
        onSelect={props.setTheme}
      />
      <MainMenu.ItemCustom>
        <LanguageList style={{ width: "100%" }} />
      </MainMenu.ItemCustom>
      <MainMenu.DefaultItems.ChangeCanvasBackground />
    </MainMenu>
  );
});
