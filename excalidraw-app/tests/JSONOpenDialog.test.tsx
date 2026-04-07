import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from "@testing-library/react";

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

// ── Atom mocks ──────────────────────────────────────────────────────────────
const driveBackedFileAtom = Symbol("driveBackedFileAtom");
const driveSyncStatusAtom = Symbol("driveSyncStatusAtom");

let mockDriveBackedFile: { fileId: string; fileName: string } | null = null;
let mockSyncStatus: string = "idle";

const mockAppJotaiStore = {
  get: vi.fn().mockImplementation((atom: symbol) => {
    if (atom === driveBackedFileAtom) {
      return mockDriveBackedFile;
    }
    if (atom === driveSyncStatusAtom) {
      return mockSyncStatus;
    }
    return null;
  }),
  set: vi.fn(),
};

vi.mock("../app-jotai", () => ({
  driveBackedFileAtom,
  driveSyncStatusAtom,
  appJotaiStore: mockAppJotaiStore,
}));

// ── Excalidraw component mocks ───────────────────────────────────────────────
const mockUpdateScene = vi.fn();
const mockAddFiles = vi.fn();
const mockExcalidrawAPI = {
  updateScene: mockUpdateScene,
  addFiles: mockAddFiles,
};

vi.mock("@excalidraw/excalidraw/components/App", () => ({
  useExcalidrawSetAppState: vi.fn(() => vi.fn()),
  useExcalidrawActionManager: vi.fn(() => ({ executeAction: vi.fn() })),
  useExcalidrawElements: vi.fn(() => [{ id: "el1" }]),
  useExcalidrawAPI: vi.fn(() => mockExcalidrawAPI),
}));

vi.mock("@excalidraw/excalidraw/context/ui-appState", () => ({
  useUIAppState: vi.fn(() => ({ openDialog: { name: "openScene" } })),
}));

// ── loadFromBlob mock ────────────────────────────────────────────────────────
vi.mock("@excalidraw/excalidraw/data/blob", () => ({
  loadFromBlob: vi.fn().mockResolvedValue({
    elements: [{ id: "new-el" }],
    appState: {},
    files: {},
  }),
}));

// ── openConfirmModal mock ────────────────────────────────────────────────────
const mockOpenConfirmModal = vi.fn().mockResolvedValue(true);
vi.mock(
  "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState",
  () => ({
    openConfirmModal: (...args: any[]) => mockOpenConfirmModal(...args),
  }),
);

// ── Google Auth mock ─────────────────────────────────────────────────────────
vi.mock("../data/googleAuth", () => ({
  GoogleAuthService: {
    getStoredAuth: vi
      .fn()
      .mockReturnValue({ token: "tok", expiresAt: 9999999999 }),
    isTokenExpired: vi.fn().mockReturnValue(false),
    signIn: vi.fn().mockResolvedValue(undefined),
  },
}));

// ── UI component stubs ───────────────────────────────────────────────────────
vi.mock("@excalidraw/excalidraw/components/Dialog", () => ({
  Dialog: ({ children }: any) => <div data-testid="dialog">{children}</div>,
}));

vi.mock("@excalidraw/excalidraw/components/Card", () => ({
  Card: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("@excalidraw/excalidraw/components/ToolButton", () => ({
  ToolButton: ({ onClick, "aria-label": ariaLabel, title, disabled }: any) => (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel || title}
    >
      {ariaLabel || title}
    </button>
  ),
}));

vi.mock("@excalidraw/excalidraw/components/icons", () => ({
  exportToFileIcon: null,
}));

vi.mock("@excalidraw/excalidraw/i18n", () => ({
  t: (key: string) => key,
}));

vi.mock("@excalidraw/excalidraw/components/Trans", () => ({
  default: ({ i18nKey }: any) => <span data-i18n={i18nKey}>{i18nKey}</span>,
}));

vi.mock("@excalidraw/excalidraw/actions/actionExport", () => ({
  actionLoadScene: "actionLoadScene",
}));

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY" },
}));

// ── DriveFilePicker capture ──────────────────────────────────────────────────
let capturedOnContentLoaded:
  | ((
      content: string,
      file: { fileId: string; fileName: string },
    ) => Promise<void>)
  | null = null;

vi.mock("../components/DriveFilePicker", () => ({
  DriveFilePicker: ({ onContentLoaded }: any) => {
    capturedOnContentLoaded = onContentLoaded;
    return <div data-testid="drive-picker" />;
  },
}));

// ── Helpers ──────────────────────────────────────────────────────────────────

async function renderDialogAndShowPicker() {
  capturedOnContentLoaded = null;
  const { JSONOpenDialog } = await import("../components/JSONOpenDialog");
  render(<JSONOpenDialog cancelDriveSave={vi.fn()} />);

  // Click "Open from Drive" button to set showDrivePicker=true
  const driveBtn = screen.getByLabelText("openDialog.drive_button");
  await act(async () => {
    fireEvent.click(driveBtn);
  });

  await waitFor(() => expect(capturedOnContentLoaded).not.toBeNull());
}

const TEST_CONTENT = '{"type":"excalidraw","elements":[]}';
const TEST_DRIVE_FILE = { fileId: "f1", fileName: "file.excalidraw" };

// ── Tests ────────────────────────────────────────────────────────────────────

describe("handleDriveContentLoaded — branch: saved (no modal)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDriveBackedFile = {
      fileId: "existing",
      fileName: "existing.excalidraw",
    };
    mockSyncStatus = "saved";
    mockAppJotaiStore.get.mockImplementation((atom: symbol) => {
      if (atom === driveBackedFileAtom) {
        return mockDriveBackedFile;
      }
      if (atom === driveSyncStatusAtom) {
        return mockSyncStatus;
      }
      return null;
    });
  });

  it("skips openConfirmModal and calls updateScene directly", async () => {
    await renderDialogAndShowPicker();

    await act(async () => {
      await capturedOnContentLoaded!(TEST_CONTENT, TEST_DRIVE_FILE);
    });

    expect(mockOpenConfirmModal).not.toHaveBeenCalled();
    expect(mockUpdateScene).toHaveBeenCalled();
  });
});

describe("handleDriveContentLoaded — branch: saving→saved (wait then load)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDriveBackedFile = {
      fileId: "existing",
      fileName: "existing.excalidraw",
    };
    mockSyncStatus = "saving";
    mockAppJotaiStore.get.mockImplementation((atom: symbol) => {
      if (atom === driveBackedFileAtom) {
        return mockDriveBackedFile;
      }
      if (atom === driveSyncStatusAtom) {
        return mockSyncStatus;
      }
      return null;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for save to resolve then loads without modal", async () => {
    vi.useFakeTimers();
    await renderDialogAndShowPicker();

    let loadPromise: Promise<void>;
    await act(async () => {
      loadPromise = capturedOnContentLoaded!(TEST_CONTENT, TEST_DRIVE_FILE);
    });

    // After 100ms poll, transition to "saved"
    mockSyncStatus = "saved";
    mockAppJotaiStore.get.mockImplementation((atom: symbol) => {
      if (atom === driveBackedFileAtom) {
        return mockDriveBackedFile;
      }
      if (atom === driveSyncStatusAtom) {
        return mockSyncStatus;
      }
      return null;
    });

    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    await act(async () => {
      await loadPromise!;
    });

    expect(mockOpenConfirmModal).not.toHaveBeenCalled();
    expect(mockUpdateScene).toHaveBeenCalled();
  });
});

describe("handleDriveContentLoaded — branch: out-of-sync (modal with note)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDriveBackedFile = {
      fileId: "existing",
      fileName: "existing.excalidraw",
    };
    mockSyncStatus = "out-of-sync";
    mockAppJotaiStore.get.mockImplementation((atom: symbol) => {
      if (atom === driveBackedFileAtom) {
        return mockDriveBackedFile;
      }
      if (atom === driveSyncStatusAtom) {
        return mockSyncStatus;
      }
      return null;
    });
    mockOpenConfirmModal.mockResolvedValue(true);
  });

  it("calls openConfirmModal with description containing the out-of-sync note", async () => {
    await renderDialogAndShowPicker();

    await act(async () => {
      await capturedOnContentLoaded!(TEST_CONTENT, TEST_DRIVE_FILE);
    });

    expect(mockOpenConfirmModal).toHaveBeenCalledTimes(1);
    const callArgs = mockOpenConfirmModal.mock.calls[0][0];
    // The description should contain the out-of-sync warning text
    const descriptionStr = JSON.stringify(callArgs.description);
    expect(descriptionStr).toContain("couldn");
  });

  it("does not call updateScene when user cancels", async () => {
    mockOpenConfirmModal.mockResolvedValue(false);
    await renderDialogAndShowPicker();

    await act(async () => {
      await capturedOnContentLoaded!(TEST_CONTENT, TEST_DRIVE_FILE);
    });

    expect(mockUpdateScene).not.toHaveBeenCalled();
  });
});

describe("handleDriveContentLoaded — branch: null driveBackedFile (original modal)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDriveBackedFile = null;
    mockSyncStatus = "idle";
    mockAppJotaiStore.get.mockImplementation((atom: symbol) => {
      if (atom === driveBackedFileAtom) {
        return mockDriveBackedFile;
      }
      if (atom === driveSyncStatusAtom) {
        return mockSyncStatus;
      }
      return null;
    });
    mockOpenConfirmModal.mockResolvedValue(true);
  });

  it("calls openConfirmModal with the original loadFromFile description", async () => {
    await renderDialogAndShowPicker();

    await act(async () => {
      await capturedOnContentLoaded!(TEST_CONTENT, TEST_DRIVE_FILE);
    });

    expect(mockOpenConfirmModal).toHaveBeenCalledTimes(1);
    const callArgs = mockOpenConfirmModal.mock.calls[0][0];
    expect(callArgs.title).toBe("overwriteConfirm.modal.loadFromFile.title");
    // Description should NOT contain the out-of-sync prepended note
    const descriptionStr = JSON.stringify(callArgs.description);
    expect(descriptionStr).not.toContain("couldn");
  });

  it("calls updateScene when user confirms", async () => {
    await renderDialogAndShowPicker();

    await act(async () => {
      await capturedOnContentLoaded!(TEST_CONTENT, TEST_DRIVE_FILE);
    });

    expect(mockUpdateScene).toHaveBeenCalled();
  });

  it("does not call updateScene when user cancels", async () => {
    mockOpenConfirmModal.mockResolvedValue(false);
    await renderDialogAndShowPicker();

    await act(async () => {
      await capturedOnContentLoaded!(TEST_CONTENT, TEST_DRIVE_FILE);
    });

    expect(mockUpdateScene).not.toHaveBeenCalled();
  });
});
