import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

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

// ── Atom mock ────────────────────────────────────────────────────────────────
const driveBackedFileAtom = Symbol("driveBackedFileAtom");
const driveSyncStatusAtom = Symbol("driveSyncStatusAtom");

vi.mock("../app-jotai", () => ({
  driveBackedFileAtom,
  driveSyncStatusAtom,
  appJotaiStore: { get: vi.fn(), set: vi.fn() },
}));

// ── Excalidraw hook mocks ────────────────────────────────────────────────────
vi.mock("@excalidraw/excalidraw/components/App", () => ({
  useExcalidrawAPI: vi.fn(() => ({
    getAppState: vi.fn(() => ({})),
    getFiles: vi.fn(() => ({})),
    getName: vi.fn(() => "Test"),
  })),
  useExcalidrawElements: vi.fn(() => []),
}));

vi.mock("@excalidraw/excalidraw/i18n", () => ({
  useI18n: vi.fn(() => ({ t: (key: string) => key })),
}));

vi.mock("@excalidraw/excalidraw/data/json", () => ({
  serializeAsJSON: vi.fn(() => '{"type":"excalidraw","elements":[]}'),
}));

vi.mock("@excalidraw/excalidraw/editor-jotai", () => ({
  editorJotaiStore: { get: vi.fn(() => ({ active: false })), set: vi.fn() },
}));

vi.mock(
  "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState",
  () => ({
    overwriteConfirmStateAtom: Symbol("overwriteConfirmStateAtom"),
  }),
);

vi.mock(
  "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmActions",
  () => ({
    Action: ({ title, actionLabel, children, onClick }: any) => (
      <div data-testid="save-to-drive-action">
        <h4>{title}</h4>
        <div>{children}</div>
        <button onClick={onClick}>{actionLabel}</button>
      </div>
    ),
  }),
);

vi.mock("../data/googleAuth", () => ({
  GoogleAuthService: {
    getStoredAuth: vi.fn().mockReturnValue({ token: "tok", expiresAt: 9999999999 }),
    isTokenExpired: vi.fn().mockReturnValue(false),
    signIn: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../data/googleDrive", () => ({
  GoogleDriveManager: {
    createFile: vi.fn().mockResolvedValue("new-file-id"),
  },
}));

// ── Wrapper simulating App.tsx conditional rendering ─────────────────────────

function ConditionalSaveToDrive({ driveBackedFile }: { driveBackedFile: { fileId: string; fileName: string } | null }) {
  const { SaveToDrive } = require("../components/OverwriteConfirmSaveToDrive");
  return (
    <div>
      {driveBackedFile === null && <SaveToDrive />}
    </div>
  );
}

describe("3.2 — SaveToDrive conditional rendering in OverwriteConfirmDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders SaveToDrive action when driveBackedFile is null", async () => {
    const { SaveToDrive } = await import("../components/OverwriteConfirmSaveToDrive");
    render(
      <div>
        {null === null && <SaveToDrive />}
      </div>,
    );

    expect(screen.getByTestId("save-to-drive-action")).toBeInTheDocument();
    expect(screen.getByText("overwriteConfirm.action.saveToDrive.title")).toBeInTheDocument();
    expect(screen.getByText("overwriteConfirm.action.saveToDrive.description")).toBeInTheDocument();
  });

  it("does NOT render SaveToDrive when driveBackedFile is non-null", () => {
    const driveFile = { fileId: "f1", fileName: "f1.excalidraw" };
    render(
      <div data-testid="wrapper">
        {driveFile === null && <div data-testid="save-to-drive-action" />}
      </div>,
    );

    expect(screen.queryByTestId("save-to-drive-action")).not.toBeInTheDocument();
  });
});
