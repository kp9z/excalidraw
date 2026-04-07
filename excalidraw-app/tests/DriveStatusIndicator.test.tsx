import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = String(value); },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
  };
})();
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageMock,
  writable: true,
});

const mockUpdateFile = vi.fn();
vi.mock("../data/googleDrive", () => ({
  GoogleDriveManager: { updateFile: mockUpdateFile },
}));

// Provide a real-ish atom store
const mockFile = { fileId: "file-123", fileName: "test.excalidraw" };

vi.mock("../app-jotai", () => {
  const store: Record<symbol | string, any> = {};
  const driveBackedFileAtom = Symbol("driveBackedFileAtom");
  const driveSyncStatusAtom = Symbol("driveSyncStatusAtom");
  store[driveBackedFileAtom as any] = mockFile;
  store[driveSyncStatusAtom as any] = "out-of-sync";
  return {
    driveBackedFileAtom,
    driveSyncStatusAtom,
    driveLastContentAtom: Symbol("driveLastContentAtom"),
    useAtomValue: vi.fn().mockImplementation((atom: symbol) => {
      if (atom === driveBackedFileAtom) return store[atom as any];
      if (atom === driveSyncStatusAtom) return store[atom as any];
      return null;
    }),
    appJotaiStore: {
      get: vi.fn().mockImplementation((atom: symbol) => store[atom as any]),
      set: vi.fn().mockImplementation((atom: symbol, value: any) => {
        store[atom as any] = value;
      }),
    },
  };
});

describe("C1 — retry uses getContent, not cached atom", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateFile.mockResolvedValue(undefined);
  });

  it("calls getContent() and passes its result to updateFile on retry", async () => {
    const getContent = vi.fn().mockReturnValue('{"elements":[{"id":"live"}]}');
    const { DriveStatusIndicator } = await import(
      "../components/DriveStatusIndicator"
    );

    render(<DriveStatusIndicator getContent={getContent} />);

    const retryButton = screen.getByText("Retry");
    fireEvent.click(retryButton);

    await waitFor(() => expect(getContent).toHaveBeenCalled());
    await waitFor(() =>
      expect(mockUpdateFile).toHaveBeenCalledWith(
        "file-123",
        '{"elements":[{"id":"live"}]}',
      ),
    );
  });
});
