import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// localStorage mock
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = String(value);
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageMock,
  writable: true,
});

// Mock Excalidraw MainMenu so we can render AppMainMenu in isolation.
// MainMenu.Item renders a button with onClick=onSelect, which lets us
// simulate menu item clicks in tests.
vi.mock("@excalidraw/excalidraw/index", () => {
  const MainMenu = ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  );
  MainMenu.Item = ({
    children,
    onSelect,
  }: {
    children: React.ReactNode;
    onSelect?: () => void;
  }) => <button onClick={onSelect}>{children}</button>;
  MainMenu.DefaultItems = {
    LoadScene: () => null,
    SaveToActiveFile: () => null,
    Export: () => null,
    SaveAsImage: () => null,
    CommandPalette: () => null,
    SearchMenu: () => null,
    Help: () => null,
    // The current DefaultItems.ClearCanvas does NOT call props.onClearCanvas.
    // After the fix, this is replaced by a custom MainMenu.Item that does.
    ClearCanvas: () => <button>Clear canvas (default)</button>,
    Socials: () => null,
    Preferences: () => null,
    ToggleTheme: () => null,
    ChangeCanvasBackground: () => null,
    LiveCollaborationTrigger: () => null,
  };
  MainMenu.Separator = () => <hr />;
  MainMenu.ItemCustom = ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  );
  MainMenu.ItemLink = ({
    children,
  }: {
    children: React.ReactNode;
    [k: string]: unknown;
  }) => <button type="button">{children}</button>;
  MainMenu.Group = ({
    children,
  }: {
    children: React.ReactNode;
    [k: string]: unknown;
  }) => <div>{children}</div>;
  return { MainMenu };
});

vi.mock("@excalidraw/excalidraw/components/icons", () => ({
  loginIcon: null,
  ExcalLogo: null,
  eyeIcon: null,
}));

vi.mock("@excalidraw/common", () => ({
  isDevEnv: () => false,
}));

vi.mock("../app-language/LanguageList", () => ({
  LanguageList: () => null,
}));

vi.mock("../app_constants", () => ({
  isExcalidrawPlusSignedUser: false,
  STORAGE_KEYS: { GDRIVE_BACKED_FILE: "gdrive-backed-file" },
}));

vi.mock("../app-jotai", () => ({
  appJotaiStore: { set: vi.fn(), get: vi.fn() },
  driveBackedFileAtom: Symbol("driveBackedFileAtom"),
  driveSyncStatusAtom: Symbol("driveSyncStatusAtom"),
}));

vi.mock("../data/googleAuth", () => ({
  GoogleAuthService: {
    getStoredAuth: vi.fn().mockReturnValue(null),
    signOut: vi.fn(),
  },
}));

vi.mock("../data/googleDrive", () => ({
  GoogleDriveManager: { clearFolderCache: vi.fn() },
}));

vi.mock("../components/DebugCanvas", () => ({
  saveDebugState: vi.fn(),
}));

async function renderMenu(overrides: Record<string, unknown> = {}) {
  const { AppMainMenu } = await import("../components/AppMainMenu");
  const props = {
    onCollabDialogOpen: vi.fn(),
    isCollaborating: false,
    isCollabEnabled: false,
    theme: "light" as const,
    setTheme: vi.fn(),
    refresh: vi.fn(),
    cancelDriveSave: vi.fn(),
    onClearCanvas: vi.fn(),
    ...overrides,
  };
  render(<AppMainMenu {...(props as any)} />);
  return props;
}

describe("ClearCanvas — Drive association cleared on canvas reset", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls onClearCanvas when user confirms clearing the canvas", async () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    const props = await renderMenu();

    fireEvent.click(screen.getByText(/clear canvas/i));

    expect(props.onClearCanvas).toHaveBeenCalledTimes(1);
  });

  it("does NOT call onClearCanvas when user cancels the confirm dialog", async () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
    const props = await renderMenu();

    fireEvent.click(screen.getByText(/clear canvas/i));

    expect(props.onClearCanvas).not.toHaveBeenCalled();
  });
});
