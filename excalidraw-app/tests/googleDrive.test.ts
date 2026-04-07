import { describe, it, expect, vi, beforeEach } from "vitest";

// Node 25's built-in localStorage is a plain non-functional object.
// Replace it with a proper mock so tests can use setItem/getItem/clear/removeItem.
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

vi.mock("../data/googleAuth", () => ({
  GoogleAuthService: {
    getAccessToken: vi.fn().mockResolvedValue("mock-token"),
    clearTokens: vi.fn(),
  },
}));

describe("GoogleDriveManager.createFile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // Reset folder cache so each test starts fresh
    import("../data/googleDrive").then(({ GoogleDriveManager }) =>
      GoogleDriveManager.clearFolderCache(),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("POSTs multipart form data and returns the new file ID", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");
    GoogleDriveManager.clearFolderCache();

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        // getOrCreateFolder: search returns existing folder
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: "folder-xyz" }] }),
        })
        // createFile: upload
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: "file-abc-123" }),
        }),
    );

    const id = await GoogleDriveManager.createFile(
      "test.excalidraw",
      '{"elements":[]}',
    );
    expect(id).toBe("file-abc-123");

    const [uploadUrl, uploadOptions] = (fetch as any).mock.calls[1];
    expect(uploadUrl).toContain("upload/drive/v3/files");
    expect(uploadOptions.method).toBe("POST");
    expect(uploadOptions.headers.Authorization).toBe("Bearer mock-token");
  });
});

describe("GoogleDriveManager.updateFile", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("PATCHes the file content", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: true }));

    await GoogleDriveManager.updateFile("file-abc-123", '{"elements":[1]}');
    const [url, options] = (fetch as any).mock.calls[0];
    expect(url).toContain("file-abc-123");
    expect(options.method).toBe("PATCH");
  });

  it("throws FILE_NOT_FOUND on 404", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({ ok: false, status: 404 }),
    );

    await expect(GoogleDriveManager.updateFile("gone", "data")).rejects.toThrow(
      "FILE_NOT_FOUND",
    );
  });
});

describe("GoogleDriveManager.loadFile", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("returns file content as text", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () => '{"elements":[],"appState":{}}',
      }),
    );

    const content = await GoogleDriveManager.loadFile("file-abc-123");
    expect(content).toBe('{"elements":[],"appState":{}}');
  });
});

describe("GoogleDriveManager.listFiles", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("returns list of excalidraw files from the Excalidraw folder", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");
    GoogleDriveManager.clearFolderCache();

    const mockFiles = [
      {
        id: "f1",
        name: "diagram.excalidraw",
        modifiedTime: "2026-04-01T00:00:00Z",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        // getOrCreateFolder: search returns existing folder
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: "folder-xyz" }] }),
        })
        // listFiles query
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: mockFiles }),
        }),
    );

    const files = await GoogleDriveManager.listFiles();
    expect(files).toEqual(mockFiles);

    const [listUrl] = (fetch as any).mock.calls[1];
    expect(listUrl).toContain("folder-xyz");
    expect(listUrl).not.toContain("appDataFolder");
  });
});

describe("driveRequest 401 handling", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("clears tokens and throws UNAUTHORIZED on 401", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");
    const { GoogleDriveManager } = await import("../data/googleDrive");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({ ok: false, status: 401 }),
    );

    await expect(GoogleDriveManager.loadFile("any-id")).rejects.toThrow(
      "UNAUTHORIZED",
    );
    expect(GoogleAuthService.clearTokens).toHaveBeenCalled();
  });
});

describe("H3 — driveRequest timeout", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("throws DRIVE_TIMEOUT when fetch hangs past 15 seconds", async () => {
    vi.useFakeTimers();
    const { GoogleDriveManager } = await import("../data/googleDrive");

    // fetch that respects the AbortSignal
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url: string, options: RequestInit) => {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            const err = new Error("The operation was aborted.");
            err.name = "AbortError";
            reject(err);
          });
        });
      }),
    );

    const promise = GoogleDriveManager.loadFile("file-id");
    await vi.advanceTimersByTimeAsync(15_001);
    await expect(promise).rejects.toThrow("DRIVE_TIMEOUT");
  });

  it("resolves normally and does not leave a dangling timeout", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => '{"elements":[]}',
      }),
    );

    await expect(GoogleDriveManager.loadFile("file-id")).resolves.toBe(
      '{"elements":[]}',
    );
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });
});
