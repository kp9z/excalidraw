import {
  loginIcon,
  ExcalLogo,
  eyeIcon,
} from "@excalidraw/excalidraw/components/icons";
import { MainMenu } from "@excalidraw/excalidraw/index";
import React, { useCallback } from "react";

import { isDevEnv } from "@excalidraw/common";

import type { Theme } from "@excalidraw/element/types";

import { LanguageList } from "../app-language/LanguageList";
import { isExcalidrawPlusSignedUser, STORAGE_KEYS } from "../app_constants";
import {
  appJotaiStore,
  driveBackedFileAtom,
  driveSyncStatusAtom,
} from "../app-jotai";
import { GoogleAuthService } from "../data/googleAuth";
import { GoogleDriveManager } from "../data/googleDrive";

import { saveDebugState } from "./DebugCanvas";

export const AppMainMenu: React.FC<{
  onCollabDialogOpen: () => any;
  isCollaborating: boolean;
  isCollabEnabled: boolean;
  theme: Theme | "system";
  setTheme: (theme: Theme | "system") => void;
  refresh: () => void;
  cancelDriveSave: () => void;
  onClearCanvas: () => void;
}> = React.memo((props) => {
  const storedAuth = GoogleAuthService.getStoredAuth();

  const handleSignOut = useCallback(() => {
    props.cancelDriveSave(); // H4: cancel before mutating any state
    GoogleAuthService.signOut();
    GoogleDriveManager.clearFolderCache();
    appJotaiStore.set(driveBackedFileAtom, null);
    appJotaiStore.set(driveSyncStatusAtom, "idle");
    localStorage.removeItem(STORAGE_KEYS.GDRIVE_BACKED_FILE);
    props.refresh();
  }, [props]);

  return (
    <MainMenu>
      <MainMenu.DefaultItems.LoadScene />
      <MainMenu.DefaultItems.SaveToActiveFile />
      <MainMenu.DefaultItems.Export />
      <MainMenu.DefaultItems.SaveAsImage />
      {props.isCollabEnabled && (
        <MainMenu.DefaultItems.LiveCollaborationTrigger
          isCollaborating={props.isCollaborating}
          onSelect={() => props.onCollabDialogOpen()}
        />
      )}
      <MainMenu.DefaultItems.CommandPalette className="highlighted" />
      <MainMenu.DefaultItems.SearchMenu />
      <MainMenu.DefaultItems.Help />
      <MainMenu.Item
        onSelect={() => {
          if (
            window.confirm(
              "This will clear the canvas. Your drawing will remain saved in Drive.\n\nClear canvas?",
            )
          ) {
            props.onClearCanvas();
          }
        }}
      >
        Clear canvas
      </MainMenu.Item>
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
      {storedAuth && (
        <>
          <MainMenu.Separator />
          <MainMenu.ItemCustom>
            <div
              style={{
                padding: "4px 12px",
                fontSize: 12,
                color: "var(--color-muted)",
              }}
            >
              {storedAuth.email}
            </div>
          </MainMenu.ItemCustom>
          <MainMenu.Item onSelect={handleSignOut}>
            Sign out of Drive
          </MainMenu.Item>
        </>
      )}
    </MainMenu>
  );
});
