import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// localStorage mock (same pattern as other test files)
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

vi.mock("../app-jotai", () => ({
  driveBackedFileAtom: Symbol("driveBackedFileAtom"),
  driveSyncStatusAtom: Symbol("driveSyncStatusAtom"),
  appJotaiStore: { set: vi.fn(), get: vi.fn() },
}));

vi.mock("../data/googleDrive", () => ({
  GoogleDriveManager: {
    listFiles: vi.fn().mockResolvedValue([
      {
        id: "f1",
        name: "diagram.excalidraw",
        modifiedTime: "2026-04-01T00:00:00Z",
      },
    ]),
    loadFile: vi.fn(),
  },
}));

async function renderPicker(
  overrides: {
    onContentLoaded?: ReturnType<typeof vi.fn>;
    onClose?: ReturnType<typeof vi.fn>;
    onError?: ReturnType<typeof vi.fn>;
    cancelDriveSave?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const { DriveFilePicker } = await import("../components/DriveFilePicker");
  const { GoogleDriveManager } = await import("../data/googleDrive");
  const props = {
    onContentLoaded: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    onError: vi.fn(),
    cancelDriveSave: vi.fn(),
    ...overrides,
  };
  render(<DriveFilePicker {...props} />);
  await screen.findByText("diagram.excalidraw");
  return { props, GoogleDriveManager };
}

describe("C3 — cancelDriveSave called before loadFile", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls cancelDriveSave before loadFile when a file is picked", async () => {
    const cancelDriveSave = vi.fn();
    const { GoogleDriveManager } = await renderPicker({ cancelDriveSave });

    let cancelCalledBeforeLoad = false;
    (GoogleDriveManager.loadFile as any).mockImplementation(async () => {
      cancelCalledBeforeLoad = cancelDriveSave.mock.calls.length > 0;
      return '{"type":"excalidraw","elements":[]}';
    });

    fireEvent.click(screen.getByText("diagram.excalidraw"));

    await waitFor(() => expect(cancelDriveSave).toHaveBeenCalled());
    expect(cancelCalledBeforeLoad).toBe(true);
  });
});

describe("C4 — JSON validation on load", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls onError when loadFile returns invalid JSON", async () => {
    const onError = vi.fn();
    const { GoogleDriveManager } = await renderPicker({ onError });
    (GoogleDriveManager.loadFile as any).mockResolvedValue("not-json-at-all");

    fireEvent.click(screen.getByText("diagram.excalidraw"));

    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(
        "This file appears to be corrupted or is not a valid Excalidraw file.",
      ),
    );
  });

  it("calls onError when JSON has no elements or type field", async () => {
    const onError = vi.fn();
    const { GoogleDriveManager } = await renderPicker({ onError });
    (GoogleDriveManager.loadFile as any).mockResolvedValue('{"foo":"bar"}');

    fireEvent.click(screen.getByText("diagram.excalidraw"));

    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(
        "This file appears to be corrupted or is not a valid Excalidraw file.",
      ),
    );
  });

  it("calls onContentLoaded when JSON is valid", async () => {
    const onContentLoaded = vi.fn().mockResolvedValue(undefined);
    const { GoogleDriveManager } = await renderPicker({ onContentLoaded });
    const validContent = '{"type":"excalidraw","elements":[]}';
    (GoogleDriveManager.loadFile as any).mockResolvedValue(validContent);

    fireEvent.click(screen.getByText("diagram.excalidraw"));

    await waitFor(() =>
      expect(onContentLoaded).toHaveBeenCalledWith(validContent, {
        fileId: "f1",
        fileName: "diagram.excalidraw",
      }),
    );
  });
});

describe("C2 — DriveFilePicker does not set atoms directly", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not call appJotaiStore.set when a file is picked", async () => {
    const { appJotaiStore } = await import("../app-jotai");
    const onContentLoaded = vi.fn().mockResolvedValue(undefined);
    const { GoogleDriveManager } = await renderPicker({ onContentLoaded });
    (GoogleDriveManager.loadFile as any).mockResolvedValue(
      '{"type":"excalidraw","elements":[]}',
    );

    fireEvent.click(screen.getByText("diagram.excalidraw"));

    // Wait for the pick flow to complete before checking atom calls
    await waitFor(() => expect(onContentLoaded).toHaveBeenCalled());
    expect((vi.mocked(appJotaiStore).set as any).mock.calls.length).toBe(0);
  });
});
