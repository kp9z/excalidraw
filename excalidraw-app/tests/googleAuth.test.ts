import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { STORAGE_KEYS } from "../app_constants";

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

describe("PKCE helpers", () => {
  it("generates a base64url-encoded code verifier of the right length", async () => {
    const { generateCodeVerifier } = await import("../data/googleAuth");
    const verifier = await generateCodeVerifier();
    // 32 bytes → 43 base64url chars (no padding)
    expect(verifier).toMatch(/^[A-Za-z0-9\-_]{43}$/);
  });

  it("generates a SHA-256 code challenge from the verifier", async () => {
    const { generateCodeChallenge, generateCodeVerifier } = await import(
      "../data/googleAuth"
    );
    const verifier = await generateCodeVerifier();
    const challenge = await generateCodeChallenge(verifier);
    expect(challenge).toMatch(/^[A-Za-z0-9\-_]+$/);
    expect(challenge.length).toBeGreaterThan(0);
  });
});

describe("GoogleAuthService token storage", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubEnv("VITE_APP_GOOGLE_CLIENT_ID", "test-client-id");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
  });

  it("returns null when no tokens are stored", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");
    expect(GoogleAuthService.getStoredAuth()).toBeNull();
  });

  it("stores and retrieves tokens", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");
    GoogleAuthService.storeTokens({
      access_token: "tok123",
      refresh_token: "ref456",
      expires_in: 3600,
      email: "user@example.com",
    });
    const auth = GoogleAuthService.getStoredAuth();
    expect(auth).not.toBeNull();
    expect(auth!.accessToken).toBe("tok123");
    expect(auth!.email).toBe("user@example.com");
  });

  it("clears tokens on signOut", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");
    GoogleAuthService.storeTokens({
      access_token: "tok",
      refresh_token: "ref",
      expires_in: 3600,
      email: "user@example.com",
    });
    GoogleAuthService.signOut();
    expect(GoogleAuthService.getStoredAuth()).toBeNull();
  });

  it("reports token as expired when expiry is in the past", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");
    GoogleAuthService.storeTokens({
      access_token: "tok",
      refresh_token: "ref",
      expires_in: -1, // already expired
      email: "user@example.com",
    });
    expect(GoogleAuthService.isTokenExpired()).toBe(true);
  });

  it("refreshes access token and clears tokens on 401", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");
    localStorage.setItem(STORAGE_KEYS.GDRIVE_REFRESH_TOKEN, "old-ref");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 401,
      }),
    );

    await expect(GoogleAuthService.refreshAccessToken()).rejects.toThrow(
      "REFRESH_TOKEN_REVOKED",
    );
    expect(GoogleAuthService.getStoredAuth()).toBeNull();
  });
});

describe("H2 — singleton refresh promise", () => {
  beforeEach(() => {
    vi.resetModules(); // ensure _refreshPromise starts null for each test
    localStorage.clear();
    vi.stubEnv("VITE_APP_GOOGLE_CLIENT_ID", "test-client-id");
    // store an expired token + refresh token
    localStorage.setItem(STORAGE_KEYS.GDRIVE_ACCESS_TOKEN, "old-token");
    localStorage.setItem(STORAGE_KEYS.GDRIVE_REFRESH_TOKEN, "refresh-tok");
    localStorage.setItem(
      STORAGE_KEYS.GDRIVE_TOKEN_EXPIRY,
      String(Date.now() - 1000),
    );
    localStorage.setItem(STORAGE_KEYS.GDRIVE_EMAIL, "user@test.com");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("fires refreshAccessToken only once for concurrent getAccessToken calls", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: "new-token", expires_in: 3600 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const [t1, t2, t3] = await Promise.all([
      GoogleAuthService.getAccessToken(),
      GoogleAuthService.getAccessToken(),
      GoogleAuthService.getAccessToken(),
    ]);

    expect(t1).toBe("new-token");
    expect(t2).toBe("new-token");
    expect(t3).toBe("new-token");
    // Only one HTTP request, not three
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("H5 — OAuth error forwarding", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_APP_GOOGLE_CLIENT_ID", "test-client-id");
    // Simulate popup context: window.opener exists
    Object.defineProperty(window, "opener", {
      value: { postMessage: vi.fn() },
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(window, "opener", {
      value: null,
      writable: true,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it("posts gdrive-auth-error when ?error is present in callback URL", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");

    // Simulate callback URL: ?error=access_denied&error_description=User+denied+access
    Object.defineProperty(window, "location", {
      value: {
        search: "?error=access_denied&error_description=User+denied+access",
        origin: "http://localhost",
      },
      writable: true,
      configurable: true,
    });

    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => {});

    GoogleAuthService.handleOAuthCallback();

    expect(window.opener.postMessage).toHaveBeenCalledWith(
      {
        type: "gdrive-auth-error",
        error: "access_denied",
        description: "User denied access",
      },
      "http://localhost",
    );
    expect(closeSpy).toHaveBeenCalled();
  });

  it("still posts gdrive-auth-code when ?code is present", async () => {
    const { GoogleAuthService } = await import("../data/googleAuth");

    Object.defineProperty(window, "location", {
      value: {
        search: "?code=auth-code-xyz",
        origin: "http://localhost",
      },
      writable: true,
      configurable: true,
    });

    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => {});

    GoogleAuthService.handleOAuthCallback();

    expect(window.opener.postMessage).toHaveBeenCalledWith(
      { type: "gdrive-auth-code", code: "auth-code-xyz" },
      "http://localhost",
    );
    expect(closeSpy).toHaveBeenCalled();
  });
});
