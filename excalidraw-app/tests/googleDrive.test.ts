/**
 * Unit tests for excalidraw-app/data/googleDrive.ts
 *
 * Mocks: window.google.accounts.oauth2, fetch, localStorage
 * Tests: T022 (8 cases) + T023 (2 offline/disconnect cases)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  authorize,
  saveToDrive,
  openFromDrive,
  disconnect,
  isConnected,
  GoogleDriveAuthError,
  GoogleDriveOfflineError,
  DRIVE_LS_KEYS,
} from "../data/googleDrive";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTokenResponse(overrides: Partial<{
  access_token: string;
  expires_in: number;
  error?: string;
  error_description?: string;
}> = {}) {
  return {
    access_token: "test-access-token",
    expires_in: 3600,
    token_type: "Bearer",
    ...overrides,
  };
}

/** Simulate GIS calling the registered callback with a token response. */
function fireGISCallback(response: object) {
  const cb = (window.google.accounts.oauth2.initTokenClient as ReturnType<typeof vi.fn>)
    .mock.calls[0]?.[0]?.callback;
  if (cb) {
    cb(response);
  }
}

/** Simulate GIS calling the error_callback. */
function fireGISErrorCallback(error: object) {
  const cb = (window.google.accounts.oauth2.initTokenClient as ReturnType<typeof vi.fn>)
    .mock.calls[0]?.[0]?.error_callback;
  if (cb) {
    cb(error);
  }
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();

  // Mock localStorage
  vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null);
  vi.spyOn(Storage.prototype, "setItem").mockReturnValue(undefined);
  vi.spyOn(Storage.prototype, "removeItem").mockReturnValue(undefined);

  // Mock navigator.onLine = true by default
  Object.defineProperty(navigator, "onLine", {
    value: true,
    configurable: true,
    writable: true,
  });

  // Mock GIS
  const mockRequestAccessToken = vi.fn();
  const mockRevoke = vi.fn();
  const mockInitTokenClient = vi.fn((config: object) => ({
    requestAccessToken: mockRequestAccessToken,
    _config: config,
  }));

  window.google = {
    accounts: {
      oauth2: {
        initTokenClient: mockInitTokenClient,
        revoke: mockRevoke,
      },
    },
  } as unknown as typeof window.google;

  // Mock fetch for tokeninfo (returns email)
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ email: "user@example.com" }),
      text: () => Promise.resolve(""),
    }),
  );
});

afterEach(() => {
  // Reset module-level state by calling disconnect after each test
  disconnect();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// T022 — core unit tests
// ---------------------------------------------------------------------------

describe("authorize", () => {
  it("resolves with email on success", async () => {
    const promise = authorize();

    // GIS fires the callback with a valid token
    fireGISCallback(makeTokenResponse());

    const result = await promise;
    expect(result.email).toBe("user@example.com");
    expect(isConnected()).toBe(true);
  });

  it("throws GoogleDriveAuthError on denial", async () => {
    const promise = authorize();

    fireGISCallback(
      makeTokenResponse({ error: "access_denied", error_description: "User denied access" }),
    );

    await expect(promise).rejects.toThrow(GoogleDriveAuthError);
    await expect(promise).rejects.toThrow("User denied access");
  });
});

describe("saveToDrive", () => {
  beforeEach(async () => {
    // Pre-authorize for save tests
    const authPromise = authorize();
    fireGISCallback(makeTokenResponse());
    await authPromise;
  });

  it("POSTs multipart when no fileId stored", async () => {
    const mockFetch = vi.mocked(fetch);
    // First call is tokeninfo (from authorize), second is the Drive upload
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: "new-file-id", name: "Untitled.excalidraw" }),
      text: () => Promise.resolve(""),
    } as Response);

    const result = await saveToDrive('{"elements":[]}', undefined, "Untitled.excalidraw");

    expect(result.fileId).toBe("new-file-id");
    expect(result.fileName).toBe("Untitled.excalidraw");

    const lastFetchCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1];
    expect((lastFetchCall[0] as string).includes("upload/drive/v3/files")).toBe(true);
    expect((lastFetchCall[1] as RequestInit).method).toBe("POST");
  });

  it("PATCHes existing file when fileId provided", async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: "existing-file-id", name: "My Diagram.excalidraw" }),
      text: () => Promise.resolve(""),
    } as Response);

    const result = await saveToDrive('{"elements":[]}', "existing-file-id", "My Diagram.excalidraw");

    expect(result.fileId).toBe("existing-file-id");

    const lastFetchCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1];
    expect((lastFetchCall[0] as string).includes("existing-file-id")).toBe(true);
    expect((lastFetchCall[1] as RequestInit).method).toBe("PATCH");
  });

  it("retries once on 401 then succeeds", async () => {
    const mockFetch = vi.mocked(fetch);

    // The 401 response
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: () => Promise.resolve({}),
      text: () => Promise.resolve("Unauthorized"),
    } as Response);

    // Re-auth tokeninfo call after retry
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ email: "user@example.com" }),
      text: () => Promise.resolve(""),
    } as Response);

    // The successful retry response
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: "file-id", name: "Untitled.excalidraw" }),
      text: () => Promise.resolve(""),
    } as Response);

    // Simulate GIS silently refreshing on re-auth
    const originalInitTokenClient = window.google.accounts.oauth2.initTokenClient;
    window.google.accounts.oauth2.initTokenClient = vi.fn((config: { callback: (r: object) => void }) => {
      // Immediately fire callback for silent refresh
      setTimeout(() => config.callback(makeTokenResponse()), 0);
      return { requestAccessToken: vi.fn() };
    });

    const result = await saveToDrive('{"elements":[]}', undefined, "Untitled.excalidraw");
    expect(result.fileId).toBe("file-id");

    window.google.accounts.oauth2.initTokenClient = originalInitTokenClient;
  });

  it("creates new file and returns wasRecovered=true on 404", async () => {
    const mockFetch = vi.mocked(fetch);

    // First PATCH call returns 404
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: () => Promise.resolve({}),
      text: () => Promise.resolve("Not Found"),
    } as Response);

    // Fallback POST creates new file
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: "new-id", name: "Untitled.excalidraw" }),
      text: () => Promise.resolve(""),
    } as Response);

    const result = await saveToDrive('{"elements":[]}', "stale-file-id");

    expect(result.fileId).toBe("new-id");
    expect(result.wasRecovered).toBe(true);
  });

  it("rejects immediately with GoogleDriveOfflineError when navigator.onLine is false", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });

    await expect(saveToDrive('{"elements":[]}')).rejects.toThrow(GoogleDriveOfflineError);
  });
});

describe("openFromDrive", () => {
  beforeEach(async () => {
    // Pre-authorize
    const authPromise = authorize();
    fireGISCallback(makeTokenResponse());
    await authPromise;
  });

  it("downloads and returns file content for a given fileId", async () => {
    const mockContent = '{"elements":[{"type":"rectangle"}]}';
    const mockFetch = vi.mocked(fetch);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({}),
      text: () => Promise.resolve(mockContent),
    } as Response);

    const content = await openFromDrive("drive-file-id");
    expect(content).toBe(mockContent);

    const lastFetchCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1];
    expect((lastFetchCall[0] as string).includes("drive-file-id")).toBe(true);
    expect((lastFetchCall[1] as RequestInit).method).toBe("GET");
  });
});

// ---------------------------------------------------------------------------
// T023 — offline + disconnect tests
// ---------------------------------------------------------------------------

describe("openFromDrive offline", () => {
  it("rejects with GoogleDriveOfflineError when offline", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });

    await expect(openFromDrive("some-file-id")).rejects.toThrow(GoogleDriveOfflineError);
  });
});

describe("disconnect", () => {
  it("clears module token variables and all three localStorage Drive keys", async () => {
    // First authorize to set the token
    const authPromise = authorize();
    fireGISCallback(makeTokenResponse());
    await authPromise;

    expect(isConnected()).toBe(true);

    const removeItemSpy = vi.spyOn(Storage.prototype, "removeItem");

    disconnect();

    expect(isConnected()).toBe(false);
    expect(removeItemSpy).toHaveBeenCalledWith(DRIVE_LS_KEYS.FILE_ID);
    expect(removeItemSpy).toHaveBeenCalledWith(DRIVE_LS_KEYS.FILE_NAME);
    expect(removeItemSpy).toHaveBeenCalledWith(DRIVE_LS_KEYS.LAST_SAVED);

    // Also verify GIS revoke was called
    expect(window.google.accounts.oauth2.revoke).toHaveBeenCalled();
  });

  it("isConnected returns false after disconnect", async () => {
    const authPromise = authorize();
    fireGISCallback(makeTokenResponse());
    await authPromise;

    expect(isConnected()).toBe(true);
    disconnect();
    expect(isConnected()).toBe(false);
  });
});
