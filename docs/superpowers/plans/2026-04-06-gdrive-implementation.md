# Google Drive Integration & Cloud Run Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add multi-user Google Drive save/load to this Excalidraw fork and deploy to Google Cloud Run.

**Architecture:** A `driveBackedFileAtom` Jotai atom (persisted to localStorage) tracks whether the current scene is Drive-backed. The existing `onChange` auto-save hook checks this atom and routes to `GoogleDriveManager` (Drive REST API v3) alongside the existing `LocalData` local save. OAuth uses PKCE in a popup window — tokens stay in the browser, no backend required.

**Tech Stack:** Google Drive REST API v3, Google OAuth 2.0 PKCE, Jotai, Vitest (mocked fetch), React, Docker + nginx, Google Cloud Run

---

## File Map

| File | Action | Responsibility |
| --- | --- | --- |
| `excalidraw-app/data/googleAuth.ts` | Create | PKCE OAuth: sign-in popup, token exchange, refresh, sign-out |
| `excalidraw-app/data/googleDrive.ts` | Create | Drive REST API: create, update, load, list files |
| `excalidraw-app/components/JSONOpenDialog.tsx` | Create | "Open" card modal (mirrors JSONExportDialog) |
| `excalidraw-app/components/DriveFilePicker.tsx` | Create | File list shown after "Open from Drive" is clicked |
| `excalidraw-app/components/DriveStatusIndicator.tsx` | Create | Canvas status pill: saving / saved / out-of-sync |
| `excalidraw-app/tests/googleAuth.test.ts` | Create | Unit tests for GoogleAuthService |
| `excalidraw-app/tests/googleDrive.test.ts` | Create | Unit tests for GoogleDriveManager |
| `excalidraw-app/app-jotai.ts` | Modify | Add 3 new Drive atoms |
| `excalidraw-app/app_constants.ts` | Modify | Add Drive storage keys and constants |
| `excalidraw-app/App.tsx` | Modify | Drive save routing in onChange, OAuth callback handler, beforeunload, wire dialogs |
| `excalidraw-app/components/AppMainMenu.tsx` | Modify | Add Account section (email + sign out) when signed in |
| `packages/excalidraw/components/main-menu/DefaultItems.tsx` | Modify | Change LoadScene to open "openScene" dialog |
| `packages/excalidraw/types.ts` | Modify | Add `"openScene"` to `openDialog` union type |
| `packages/excalidraw/locales/en.json` | Modify | Add Drive-related i18n strings |
| `Dockerfile` | Create | Multi-stage: Node build → nginx serve |

---

## Task 1: Drive constants and Jotai atoms

**Files:**

- Modify: `excalidraw-app/app_constants.ts`
- Modify: `excalidraw-app/app-jotai.ts`

- [ ] **Step 1: Add Drive storage key constants to `app_constants.ts`**

Append to the `STORAGE_KEYS` object and add a new Drive constants block:

```typescript
// In STORAGE_KEYS object, add:
  GDRIVE_BACKED_FILE: "gdrive-backed-file",
  GDRIVE_ACCESS_TOKEN: "gdrive-access-token",
  GDRIVE_REFRESH_TOKEN: "gdrive-refresh-token",
  GDRIVE_TOKEN_EXPIRY: "gdrive-token-expiry",
  GDRIVE_EMAIL: "gdrive-email",
```

Also add after the `STORAGE_KEYS` block:

```typescript
export const GDRIVE_SAVE_DEBOUNCE_MS = 2000;
```

- [ ] **Step 2: Add Drive atoms to `app-jotai.ts`**

Add to the bottom of `excalidraw-app/app-jotai.ts`:

```typescript
import { STORAGE_KEYS } from "./app_constants";

export type DriveBackedFile = { fileId: string; fileName: string };
export type DriveSyncStatus = "idle" | "saving" | "saved" | "out-of-sync";

// Persisted to localStorage so Drive-backed state survives page refresh
function loadDriveBackedFile(): DriveBackedFile | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.GDRIVE_BACKED_FILE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export const driveBackedFileAtom = atom<DriveBackedFile | null>(
  loadDriveBackedFile(),
);
export const driveAuthAtom = atom<{
  accessToken: string;
  email: string;
} | null>(null);
export const driveSyncStatusAtom = atom<DriveSyncStatus>("idle");
```

- [ ] **Step 3: Verify TypeScript compiles**

```bash
yarn test:typecheck
```

Expected: no new errors.

- [ ] **Step 4: Commit**

```bash
git add excalidraw-app/app_constants.ts excalidraw-app/app-jotai.ts
git commit -m "feat(drive): add Drive atoms and storage constants"
```

---

## Task 2: GoogleAuthService

**Files:**

- Create: `excalidraw-app/data/googleAuth.ts`
- Create: `excalidraw-app/tests/googleAuth.test.ts`

- [ ] **Step 1: Write failing tests**

Create `excalidraw-app/tests/googleAuth.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// We test the pure helper logic directly; the module is imported after mocks are set up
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
    localStorage.setItem("gdrive-refresh-token", "old-ref");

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
```

- [ ] **Step 2: Run to confirm they fail**

```bash
yarn vitest run excalidraw-app/tests/googleAuth.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `excalidraw-app/data/googleAuth.ts`**

```typescript
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const SESSION_KEY_VERIFIER = "gdrive_code_verifier";

// ─── PKCE helpers (exported for testing) ─────────────────────────────────────

function base64urlEncode(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

export async function generateCodeVerifier(): Promise<string> {
  const array = crypto.getRandomValues(new Uint8Array(32));
  return base64urlEncode(array.buffer);
}

export async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64urlEncode(digest);
}

// ─── GoogleAuthService ────────────────────────────────────────────────────────

export const GoogleAuthService = {
  getClientId(): string {
    const id = import.meta.env.VITE_APP_GOOGLE_CLIENT_ID;
    if (!id) {
      throw new Error("VITE_APP_GOOGLE_CLIENT_ID is not configured");
    }
    return id;
  },

  getStoredAuth(): {
    accessToken: string;
    email: string;
    expiresAt: number;
  } | null {
    const accessToken = localStorage.getItem("gdrive-access-token");
    const email = localStorage.getItem("gdrive-email");
    const expiresAt = localStorage.getItem("gdrive-token-expiry");
    if (!accessToken || !email || !expiresAt) {
      return null;
    }
    return { accessToken, email, expiresAt: parseInt(expiresAt, 10) };
  },

  isTokenExpired(): boolean {
    const stored = this.getStoredAuth();
    if (!stored) {
      return true;
    }
    return Date.now() >= stored.expiresAt - 60_000; // 1-min buffer
  },

  storeTokens(tokens: {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    email: string;
  }): void {
    localStorage.setItem("gdrive-access-token", tokens.access_token);
    if (tokens.refresh_token) {
      localStorage.setItem("gdrive-refresh-token", tokens.refresh_token);
    }
    localStorage.setItem(
      "gdrive-token-expiry",
      String(Date.now() + tokens.expires_in * 1000),
    );
    localStorage.setItem("gdrive-email", tokens.email);
  },

  clearTokens(): void {
    localStorage.removeItem("gdrive-access-token");
    localStorage.removeItem("gdrive-refresh-token");
    localStorage.removeItem("gdrive-token-expiry");
    localStorage.removeItem("gdrive-email");
  },

  signOut(): void {
    this.clearTokens();
  },

  async getAccessToken(): Promise<string> {
    if (!this.isTokenExpired()) {
      return this.getStoredAuth()!.accessToken;
    }
    return this.refreshAccessToken();
  },

  async refreshAccessToken(): Promise<string> {
    const refreshToken = localStorage.getItem("gdrive-refresh-token");
    if (!refreshToken) {
      throw new Error("REFRESH_TOKEN_REVOKED");
    }

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.getClientId(),
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });

    if (res.status === 401 || res.status === 400) {
      this.clearTokens();
      throw new Error("REFRESH_TOKEN_REVOKED");
    }
    if (!res.ok) {
      throw new Error(`Token refresh failed: ${res.status}`);
    }

    const data = await res.json();
    const stored = this.getStoredAuth();
    this.storeTokens({
      access_token: data.access_token,
      expires_in: data.expires_in,
      email: stored?.email ?? "",
    });
    return data.access_token;
  },

  /** Opens an OAuth popup and resolves with the authenticated user's email */
  async signIn(): Promise<string> {
    const verifier = await generateCodeVerifier();
    const challenge = await generateCodeChallenge(verifier);
    sessionStorage.setItem(SESSION_KEY_VERIFIER, verifier);

    const params = new URLSearchParams({
      client_id: this.getClientId(),
      redirect_uri: window.location.origin,
      response_type: "code",
      scope: SCOPE,
      code_challenge: challenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
    });

    return new Promise((resolve, reject) => {
      const popup = window.open(
        `${GOOGLE_AUTH_URL}?${params}`,
        "gdrive-auth",
        "width=500,height=620,left=300,top=100",
      );

      const onMessage = async (event: MessageEvent) => {
        if (event.origin !== window.location.origin) {
          return;
        }
        if (event.data?.type !== "gdrive-auth-code") {
          return;
        }
        window.removeEventListener("message", onMessage);
        clearInterval(pollTimer);
        popup?.close();

        try {
          const email = await this.exchangeCode(event.data.code);
          resolve(email);
        } catch (err) {
          reject(err);
        }
      };

      window.addEventListener("message", onMessage);

      // Close detection
      const pollTimer = setInterval(() => {
        if (popup?.closed) {
          clearInterval(pollTimer);
          window.removeEventListener("message", onMessage);
          reject(new Error("Sign-in cancelled"));
        }
      }, 500);
    });
  },

  async exchangeCode(code: string): Promise<string> {
    const verifier = sessionStorage.getItem(SESSION_KEY_VERIFIER);
    if (!verifier) {
      throw new Error("No PKCE code verifier found");
    }
    sessionStorage.removeItem(SESSION_KEY_VERIFIER);

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.getClientId(),
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: window.location.origin,
      }),
    });

    if (!res.ok) {
      throw new Error(`Token exchange failed: ${res.status}`);
    }
    const tokens = await res.json();

    const userInfoRes = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const userInfo = await userInfoRes.json();

    this.storeTokens({ ...tokens, email: userInfo.email });
    return userInfo.email as string;
  },

  /** Call this on app load in a popup window to complete the OAuth flow */
  handleOAuthCallback(): void {
    if (!window.opener) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    if (!code) {
      return;
    }
    window.opener.postMessage(
      { type: "gdrive-auth-code", code },
      window.location.origin,
    );
    window.close();
  },
};
```

- [ ] **Step 4: Run tests**

```bash
yarn vitest run excalidraw-app/tests/googleAuth.test.ts
```

Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add excalidraw-app/data/googleAuth.ts excalidraw-app/tests/googleAuth.test.ts
git commit -m "feat(drive): add GoogleAuthService with PKCE OAuth"
```

---

## Task 3: GoogleDriveManager

**Files:**

- Create: `excalidraw-app/data/googleDrive.ts`
- Create: `excalidraw-app/tests/googleDrive.test.ts`

- [ ] **Step 1: Write failing tests**

Create `excalidraw-app/tests/googleDrive.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../data/googleAuth", () => ({
  GoogleAuthService: {
    getAccessToken: vi.fn().mockResolvedValue("mock-token"),
    clearTokens: vi.fn(),
  },
}));

describe("GoogleDriveManager.createFile", () => {
  beforeEach(() => vi.resetAllMocks());

  it("POSTs multipart form data and returns the new file ID", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "file-abc-123" }),
      }),
    );

    const id = await GoogleDriveManager.createFile(
      "test.excalidraw",
      '{"elements":[]}',
    );
    expect(id).toBe("file-abc-123");

    const [url, options] = (fetch as any).mock.calls[0];
    expect(url).toContain("upload/drive/v3/files");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer mock-token");
  });
});

describe("GoogleDriveManager.updateFile", () => {
  beforeEach(() => vi.resetAllMocks());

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

  it("returns list of excalidraw files from appDataFolder", async () => {
    const { GoogleDriveManager } = await import("../data/googleDrive");

    const mockFiles = [
      {
        id: "f1",
        name: "diagram.excalidraw",
        modifiedTime: "2026-04-01T00:00:00Z",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ files: mockFiles }),
      }),
    );

    const files = await GoogleDriveManager.listFiles();
    expect(files).toEqual(mockFiles);

    const [url] = (fetch as any).mock.calls[0];
    expect(url).toContain("spaces=appDataFolder");
  });
});
```

- [ ] **Step 2: Run to confirm they fail**

```bash
yarn vitest run excalidraw-app/tests/googleDrive.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `excalidraw-app/data/googleDrive.ts`**

```typescript
import { GoogleAuthService } from "./googleAuth";

const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

async function driveRequest(
  url: string,
  options: RequestInit & { headers?: Record<string, string> } = {},
): Promise<Response> {
  const token = await GoogleAuthService.getAccessToken();
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  if (res.status === 401) {
    GoogleAuthService.clearTokens();
    throw new Error("UNAUTHORIZED");
  }
  return res;
}

export type DriveFile = {
  id: string;
  name: string;
  modifiedTime: string;
};

export const GoogleDriveManager = {
  async createFile(fileName: string, content: string): Promise<string> {
    const metadata = JSON.stringify({
      name: fileName,
      parents: ["appDataFolder"],
    });
    const form = new FormData();
    form.append("metadata", new Blob([metadata], { type: "application/json" }));
    form.append("file", new Blob([content], { type: "application/json" }));

    const res = await driveRequest(`${DRIVE_UPLOAD_URL}?uploadType=multipart`, {
      method: "POST",
      headers: {},
      body: form,
    });
    if (!res.ok) {
      throw new Error(`Drive create failed: ${res.status}`);
    }
    const data = await res.json();
    return data.id as string;
  },

  async updateFile(fileId: string, content: string): Promise<void> {
    const res = await driveRequest(
      `${DRIVE_UPLOAD_URL}/${fileId}?uploadType=media`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: content,
      },
    );
    if (res.status === 404) {
      throw new Error("FILE_NOT_FOUND");
    }
    if (!res.ok) {
      throw new Error(`Drive update failed: ${res.status}`);
    }
  },

  async loadFile(fileId: string): Promise<string> {
    const res = await driveRequest(`${DRIVE_FILES_URL}/${fileId}?alt=media`);
    if (!res.ok) {
      throw new Error(`Drive load failed: ${res.status}`);
    }
    return res.text();
  },

  async listFiles(): Promise<DriveFile[]> {
    const params = new URLSearchParams({
      spaces: "appDataFolder",
      fields: "files(id,name,modifiedTime)",
      q: "name contains '.excalidraw'",
      orderBy: "modifiedTime desc",
    });
    const res = await driveRequest(`${DRIVE_FILES_URL}?${params}`);
    if (!res.ok) {
      throw new Error(`Drive list failed: ${res.status}`);
    }
    const data = await res.json();
    return data.files as DriveFile[];
  },
};
```

- [ ] **Step 4: Run tests**

```bash
yarn vitest run excalidraw-app/tests/googleDrive.test.ts
```

Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add excalidraw-app/data/googleDrive.ts excalidraw-app/tests/googleDrive.test.ts
git commit -m "feat(drive): add GoogleDriveManager (REST API v3)"
```

---

## Task 4: Drive save routing in onChange

**Files:**

- Modify: `excalidraw-app/App.tsx`

This task wires the Drive save into the existing auto-save loop. It also adds the OAuth callback handler (for the popup redirect) and the `beforeunload` warning.

- [ ] **Step 1: Add imports to `App.tsx`**

Add to the existing imports at the top of `excalidraw-app/App.tsx`:

```typescript
import { debounce } from "@excalidraw/common";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import {
  driveBackedFileAtom,
  driveSyncStatusAtom,
  type DriveBackedFile,
  appJotaiStore,
} from "./app-jotai";
import { GoogleAuthService } from "./data/googleAuth";
import { GoogleDriveManager } from "./data/googleDrive";
import { GDRIVE_SAVE_DEBOUNCE_MS, STORAGE_KEYS } from "./app_constants";
```

> Note: `debounce` and `serializeAsJSON` may already be imported elsewhere in `App.tsx` — check for duplicates and merge rather than adding new import lines.

- [ ] **Step 2: Handle OAuth popup callback on app load**

Inside the `App` component, add this effect before the `onChange` definition:

```typescript
// Handle OAuth callback when running in a popup
useEffect(() => {
  GoogleAuthService.handleOAuthCallback();
}, []);
```

- [ ] **Step 3: Add Drive save function inside the App component**

Add the debounced Drive save after the `onChange` definition (around line 690):

```typescript
const driveSaveDebounced = useMemo(
  () =>
    debounce(
      async (
        elements: readonly OrderedExcalidrawElement[],
        appState: AppState,
        files: BinaryFiles,
      ) => {
        const driveFile = appJotaiStore.get(driveBackedFileAtom);
        if (!driveFile) {
          return;
        }

        appJotaiStore.set(driveSyncStatusAtom, "saving");

        const content = serializeAsJSON(elements, appState, files, "local");

        try {
          await GoogleDriveManager.updateFile(driveFile.fileId, content);
          appJotaiStore.set(driveSyncStatusAtom, "saved");
        } catch (err: any) {
          if (err.message === "FILE_NOT_FOUND") {
            // File was deleted externally — recreate it
            try {
              const newFileId = await GoogleDriveManager.createFile(
                driveFile.fileName,
                content,
              );
              const newDriveFile: DriveBackedFile = {
                fileId: newFileId,
                fileName: driveFile.fileName,
              };
              appJotaiStore.set(driveBackedFileAtom, newDriveFile);
              localStorage.setItem(
                STORAGE_KEYS.GDRIVE_BACKED_FILE,
                JSON.stringify(newDriveFile),
              );
              appJotaiStore.set(driveSyncStatusAtom, "saved");
            } catch {
              appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
            }
          } else if (err.message === "REFRESH_TOKEN_REVOKED") {
            appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
          } else {
            appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
          }
        }
      },
      GDRIVE_SAVE_DEBOUNCE_MS,
    ),
  [],
);
```

- [ ] **Step 4: Update `onChange` to call Drive save**

In the existing `onChange` function, add Drive routing after the existing `LocalData.save()` call:

```typescript
const onChange = (
  elements: readonly OrderedExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
) => {
  if (collabAPI?.isCollaborating()) {
    collabAPI.syncElements(elements);
  }

  if (!LocalData.isSavePaused()) {
    LocalData.save(elements, appState, files, () => {
      // ... existing callback unchanged
    });
  }

  // Drive save routing — runs alongside local save
  if (appJotaiStore.get(driveBackedFileAtom)) {
    driveSaveDebounced(elements, appState, files);
  }
};
```

- [ ] **Step 5: Persist `driveBackedFileAtom` changes to localStorage**

Subscribe to atom changes to keep localStorage in sync. Add after `driveSaveDebounced`:

```typescript
useEffect(() => {
  return appJotaiStore.sub(driveBackedFileAtom, () => {
    const val = appJotaiStore.get(driveBackedFileAtom);
    if (val) {
      localStorage.setItem(
        STORAGE_KEYS.GDRIVE_BACKED_FILE,
        JSON.stringify(val),
      );
    } else {
      localStorage.removeItem(STORAGE_KEYS.GDRIVE_BACKED_FILE);
    }
  });
}, []);
```

- [ ] **Step 6: Add `beforeunload` warning when out-of-sync**

```typescript
useEffect(() => {
  const handler = (event: BeforeUnloadEvent) => {
    if (appJotaiStore.get(driveSyncStatusAtom) === "out-of-sync") {
      event.preventDefault();
      event.returnValue =
        "Your drawing hasn't synced to Google Drive. Changes are saved locally.";
    }
  };
  window.addEventListener("beforeunload", handler);
  return () => window.removeEventListener("beforeunload", handler);
}, []);
```

- [ ] **Step 7: Typecheck**

```bash
yarn test:typecheck
```

Expected: no new errors.

- [ ] **Step 8: Commit**

```bash
git add excalidraw-app/App.tsx
git commit -m "feat(drive): route auto-save to Drive when file is Drive-backed"
```

---

## Task 5: DriveStatusIndicator component

**Files:**

- Create: `excalidraw-app/components/DriveStatusIndicator.tsx`
- Modify: `excalidraw-app/App.tsx`

- [ ] **Step 1: Create `DriveStatusIndicator.tsx`**

```typescript
import React from "react";
import {
  useAtomValue,
  driveBackedFileAtom,
  driveSyncStatusAtom,
  appJotaiStore,
} from "../app-jotai";
import { GoogleDriveManager } from "../data/googleDrive";

export const DriveStatusIndicator: React.FC = () => {
  const driveFile = useAtomValue(driveBackedFileAtom);
  const status = useAtomValue(driveSyncStatusAtom);

  if (!driveFile) {
    return null;
  }

  const handleRetry = async () => {
    // Trigger a manual save attempt by setting status back to idle
    // The next onChange will pick it up; force immediate by dispatching a no-op
    appJotaiStore.set(driveSyncStatusAtom, "idle");
    // Re-dispatch last save — simplest approach: rely on user making a change.
    // For now, show "Retrying…" optimistically.
    appJotaiStore.set(driveSyncStatusAtom, "saving");
    try {
      const content = localStorage.getItem("excalidraw") ?? "{}";
      await GoogleDriveManager.updateFile(driveFile.fileId, content);
      appJotaiStore.set(driveSyncStatusAtom, "saved");
    } catch {
      appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
    }
  };

  const label: Record<typeof status, string> = {
    idle: "",
    saving: "Saving to Drive…",
    saved: "Saved to Drive ✓",
    "out-of-sync": "Out of sync with Drive",
  };

  return (
    <div
      style={{
        position: "fixed",
        top: 12,
        right: 16,
        display: "flex",
        alignItems: "center",
        gap: 8,
        fontSize: 12,
        padding: "4px 10px",
        borderRadius: 6,
        background: "var(--color-surface-high)",
        border: "1px solid var(--color-border)",
        zIndex: 10,
        opacity: status === "idle" ? 0 : 1,
        transition: "opacity 0.2s",
      }}
    >
      <span
        style={{
          color:
            status === "out-of-sync"
              ? "var(--color-warning)"
              : status === "saved"
              ? "var(--color-success)"
              : "var(--color-text-muted)",
        }}
      >
        {label[status]}
      </span>
      {status === "out-of-sync" && (
        <button
          type="button"
          onClick={handleRetry}
          style={{
            fontSize: 11,
            cursor: "pointer",
            textDecoration: "underline",
            background: "none",
            border: "none",
            padding: 0,
            color: "var(--color-accent)",
          }}
        >
          Retry
        </button>
      )}
    </div>
  );
};
```

- [ ] **Step 2: Mount it in `App.tsx`**

Inside the JSX return of `App.tsx`, add `<DriveStatusIndicator />` alongside the other top-level components:

```typescript
import { DriveStatusIndicator } from "./components/DriveStatusIndicator";

// Inside the return, alongside <ErrorDialog />, <OverwriteConfirmDialog />, etc.:
<DriveStatusIndicator />;
```

- [ ] **Step 3: Typecheck**

```bash
yarn test:typecheck
```

- [ ] **Step 4: Commit**

```bash
git add excalidraw-app/components/DriveStatusIndicator.tsx excalidraw-app/App.tsx
git commit -m "feat(drive): add DriveStatusIndicator canvas pill"
```

---

## Task 6: Open dialog with Drive option

**Files:**

- Modify: `packages/excalidraw/types.ts`
- Create: `excalidraw-app/components/DriveFilePicker.tsx`
- Create: `excalidraw-app/components/JSONOpenDialog.tsx`
- Modify: `packages/excalidraw/components/main-menu/DefaultItems.tsx`
- Modify: `packages/excalidraw/locales/en.json`
- Modify: `excalidraw-app/App.tsx`

- [ ] **Step 1: Add `"openScene"` to the `openDialog` type in `packages/excalidraw/types.ts`**

Find:

```typescript
  openDialog:
    | null
    | { name: "imageExport" | "help" | "jsonExport" }
```

Change to:

```typescript
  openDialog:
    | null
    | { name: "imageExport" | "help" | "jsonExport" | "openScene" }
```

- [ ] **Step 2: Add i18n strings to `packages/excalidraw/locales/en.json`**

Add to the `"buttons"` section:

```json
"openScene": "Open",
"openFromDrive": "Open from Google Drive",
"openFile": "Open file"
```

Add a new `"openDialog"` section:

```json
"openDialog": {
  "file_title": "Open file",
  "file_details": "Load a .excalidraw file from your device",
  "file_button": "Open file",
  "drive_title": "Open from Google Drive",
  "drive_details": "Load a drawing saved in your Google Drive",
  "drive_button": "Open from Drive"
}
```

- [ ] **Step 3: Change `LoadScene` in `DefaultItems.tsx` to open the dialog**

Find the `LoadScene` component (around line 60). Replace `handleSelect` internals so it opens the dialog instead of directly calling `actionLoadScene`:

```typescript
export const LoadScene = () => {
  const { t } = useI18n();
  const setAppState = useExcalidrawSetAppState();
  const actionManager = useExcalidrawActionManager();

  if (!actionManager.isActionEnabled(actionLoadScene)) {
    return null;
  }

  return (
    <DropdownMenuItem
      icon={LoadIcon}
      onSelect={() => setAppState({ openDialog: { name: "openScene" } })}
      data-testid="load-button"
      shortcut={getShortcutFromShortcutName("loadScene")}
      aria-label={t("buttons.load")}
    >
      {t("buttons.load")}
    </DropdownMenuItem>
  );
};
```

- [ ] **Step 4: Create `DriveFilePicker.tsx`**

This component shows after the user clicks "Open from Google Drive" — it lists their Drive files and lets them pick one.

```typescript
import React, { useEffect, useState } from "react";
import { GoogleAuthService } from "../data/googleAuth";
import { GoogleDriveManager, type DriveFile } from "../data/googleDrive";
import { driveBackedFileAtom, driveSyncStatusAtom } from "../app-jotai";
import { appJotaiStore } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";

type Props = {
  onFileLoaded: (elements: any, appState: any, files: any) => void;
  onClose: () => void;
  onError: (message: string) => void;
};

export const DriveFilePicker: React.FC<Props> = ({
  onFileLoaded,
  onClose,
  onError,
}) => {
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const stored = GoogleAuthService.getStoredAuth();
        if (!stored) {
          await GoogleAuthService.signIn();
        }
        const list = await GoogleDriveManager.listFiles();
        setFiles(list);
      } catch (err: any) {
        onError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [onError]);

  const handlePick = async (file: DriveFile) => {
    setPicking(file.id);
    try {
      const content = await GoogleDriveManager.loadFile(file.id);
      const parsed = JSON.parse(content);
      const driveFile = { fileId: file.id, fileName: file.name };
      appJotaiStore.set(driveBackedFileAtom, driveFile);
      appJotaiStore.set(driveSyncStatusAtom, "saved");
      localStorage.setItem(
        STORAGE_KEYS.GDRIVE_BACKED_FILE,
        JSON.stringify(driveFile),
      );
      onFileLoaded(
        parsed.elements ?? [],
        parsed.appState ?? {},
        parsed.files ?? {},
      );
      onClose();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setPicking(null);
    }
  };

  if (loading) {
    return (
      <p style={{ padding: 16, color: "var(--color-text-muted)" }}>
        Loading your Drive files…
      </p>
    );
  }

  if (files.length === 0) {
    return (
      <p style={{ padding: 16, color: "var(--color-text-muted)" }}>
        No .excalidraw files found in your Google Drive.
      </p>
    );
  }

  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 8 }}>
      {files.map((file) => (
        <li key={file.id}>
          <button
            type="button"
            disabled={picking === file.id}
            onClick={() => handlePick(file)}
            style={{
              width: "100%",
              textAlign: "left",
              padding: "8px 12px",
              cursor: "pointer",
              background: "none",
              border: "none",
              borderRadius: 4,
              fontSize: 13,
            }}
          >
            <strong>{file.name}</strong>
            <span
              style={{
                marginLeft: 8,
                color: "var(--color-text-muted)",
                fontSize: 11,
              }}
            >
              {new Date(file.modifiedTime).toLocaleDateString()}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
};
```

- [ ] **Step 5: Create `JSONOpenDialog.tsx`**

```typescript
import React, { useState } from "react";
import { t } from "@excalidraw/excalidraw/i18n";
import { Card } from "@excalidraw/excalidraw/components/Card";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { ToolButton } from "@excalidraw/excalidraw/components/ToolButton";
import { exportToFileIcon } from "@excalidraw/excalidraw/components/icons";
import { GoogleAuthService } from "../data/googleAuth";
import { DriveFilePicker } from "./DriveFilePicker";

import type { UIAppState } from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";

// Simple Google Drive icon (G mark)
const DriveIcon = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <path d="M10 2L3 14h4l3-5.5L13 14h4L10 2z" fill="#4285F4" />
    <path d="M3 14l4-7h6l4 7H3z" fill="#34A853" opacity=".5" />
  </svg>
);

type Props = {
  appState: UIAppState;
  setAppState: React.Component<any, UIAppState>["setState"];
  onLoadScene: (
    elements: OrderedExcalidrawElement[],
    appState: Partial<UIAppState>,
    files: BinaryFiles,
  ) => void;
  onOpenFile: () => void; // triggers native file picker (calls actionLoadScene)
};

export const JSONOpenDialog: React.FC<Props> = ({
  appState,
  setAppState,
  onLoadScene,
  onOpenFile,
}) => {
  const [showDrivePicker, setShowDrivePicker] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  const handleClose = () => {
    setAppState({ openDialog: null });
    setShowDrivePicker(false);
    setDriveError(null);
  };

  const handleOpenDrive = async () => {
    const stored = GoogleAuthService.getStoredAuth();
    if (!stored) {
      try {
        await GoogleAuthService.signIn();
      } catch (err: any) {
        if (err.message !== "Sign-in cancelled") {
          setDriveError(err.message);
        }
        return;
      }
    }
    setShowDrivePicker(true);
  };

  if (appState.openDialog?.name !== "openScene") {
    return null;
  }

  return (
    <Dialog onCloseRequest={handleClose} title={t("buttons.openScene")}>
      {showDrivePicker ? (
        <DriveFilePicker
          onFileLoaded={(elements, loadedAppState, files) =>
            onLoadScene(elements, loadedAppState, files)
          }
          onClose={handleClose}
          onError={(msg) => setDriveError(msg)}
        />
      ) : (
        <div className="ExportDialog ExportDialog--json">
          {driveError && (
            <p
              style={{
                color: "var(--color-error)",
                padding: "0 16px 8px",
                fontSize: 13,
              }}
            >
              {driveError}
            </p>
          )}
          <div className="ExportDialog-cards">
            <Card color="lime">
              <div className="Card-icon">{exportToFileIcon}</div>
              <h2>{t("openDialog.file_title")}</h2>
              <div className="Card-details">{t("openDialog.file_details")}</div>
              <ToolButton
                className="Card-button"
                type="button"
                title={t("openDialog.file_button")}
                aria-label={t("openDialog.file_button")}
                showAriaLabel={true}
                onClick={() => {
                  handleClose();
                  onOpenFile();
                }}
              />
            </Card>
            <Card color="indigo">
              <div className="Card-icon">{DriveIcon}</div>
              <h2>{t("openDialog.drive_title")}</h2>
              <div className="Card-details">
                {t("openDialog.drive_details")}
              </div>
              <ToolButton
                className="Card-button"
                type="button"
                title={t("openDialog.drive_button")}
                aria-label={t("openDialog.drive_button")}
                showAriaLabel={true}
                onClick={handleOpenDrive}
              />
            </Card>
          </div>
        </div>
      )}
    </Dialog>
  );
};
```

> **Note on "Open file" card:** When clicked it should close the dialog and then trigger the native file picker. Wire this in App.tsx by handling the `openScene` dialog close + immediately calling `actionLoadScene`. The simplest approach: pass `actionManager.executeAction(actionLoadScene)` as a callback to `JSONOpenDialog` and call it from the "Open file" card button.

- [ ] **Step 6: Mount `JSONOpenDialog` in `App.tsx`**

Import and add alongside other dialogs:

```typescript
import { JSONOpenDialog } from "./components/JSONOpenDialog";

// Inside the return JSX, alongside JSONExportDialog:
<JSONOpenDialog
  appState={appState}
  setAppState={setAppState}
  onLoadScene={(elements, loadedAppState, files) => {
    excalidrawAPI?.updateScene({
      elements,
      appState: loadedAppState,
      files,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }}
  onOpenFile={() =>
    excalidrawAPI && actionManager.executeAction(actionLoadScene)
  }
/>;
```

- [ ] **Step 7: Typecheck**

```bash
yarn test:typecheck
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add packages/excalidraw/types.ts \
        packages/excalidraw/locales/en.json \
        packages/excalidraw/components/main-menu/DefaultItems.tsx \
        excalidraw-app/components/DriveFilePicker.tsx \
        excalidraw-app/components/JSONOpenDialog.tsx \
        excalidraw-app/App.tsx
git commit -m "feat(drive): add Open dialog with Google Drive option"
```

---

## Task 7: Save to Drive card in Save to… dialog

**Files:**

- Modify: `excalidraw-app/App.tsx`
- Modify: `packages/excalidraw/locales/en.json`

The `JSONExportDialog` already accepts a `renderCustomUI` prop in `ExportOpts`. We add a Drive card there.

- [ ] **Step 1: Add i18n strings for Drive export card**

In `packages/excalidraw/locales/en.json`, add to the `"exportDialog"` section:

```json
"drive_title": "Google Drive",
"drive_details": "Save to your Google Drive. Auto-saves going forward.",
"drive_button": "Save to Drive"
```

- [ ] **Step 2: Add Drive card to `renderCustomUI` in `App.tsx`**

Find the `renderCustomUI` callback inside `UIOptions.canvasActions.export` (around line 922). Add the Drive card alongside the existing `ExportToExcalidrawPlus`:

```typescript
renderCustomUI: excalidrawAPI
  ? (elements, appState, files) => {
      return (
        <>
          <ExportToExcalidrawPlus
            elements={elements}
            appState={appState}
            files={files}
            name={excalidrawAPI.getName()}
            onError={(error) => {
              excalidrawAPI?.updateScene({
                appState: { errorMessage: error.message },
              });
            }}
            onSuccess={() => {
              excalidrawAPI.updateScene({
                appState: { openDialog: null },
              });
            }}
          />
          <SaveToDriveCard
            elements={elements}
            appState={appState}
            files={files}
            name={excalidrawAPI.getName()}
            onSuccess={() =>
              excalidrawAPI.updateScene({ appState: { openDialog: null } })
            }
            onError={(msg) =>
              excalidrawAPI?.updateScene({
                appState: { errorMessage: msg },
              })
            }
          />
        </>
      );
    }
  : undefined,
```

- [ ] **Step 3: Create `SaveToDriveCard` in `App.tsx`** (inline component above the `App` function)

```typescript
const SaveToDriveCard: React.FC<{
  elements: readonly OrderedExcalidrawElement[];
  appState: AppState;
  files: BinaryFiles;
  name: string;
  onSuccess: () => void;
  onError: (msg: string) => void;
}> = ({ elements, appState, files, name, onSuccess, onError }) => {
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const stored = GoogleAuthService.getStoredAuth();
      if (!stored) {
        await GoogleAuthService.signIn();
      }
      const content = serializeAsJSON(elements, appState, files, "local");
      const fileName = `${name || "Untitled"}.excalidraw`;
      const fileId = await GoogleDriveManager.createFile(fileName, content);
      const driveFile: DriveBackedFile = { fileId, fileName };
      appJotaiStore.set(driveBackedFileAtom, driveFile);
      appJotaiStore.set(driveSyncStatusAtom, "saved");
      onSuccess();
    } catch (err: any) {
      if (err.message !== "Sign-in cancelled") {
        onError(err.message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card color="indigo">
      <div className="Card-icon">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
          <path d="M12 2L4 16h5l3-5.5 3 5.5h5L12 2z" fill="#4285F4" />
        </svg>
      </div>
      <h2>{t("exportDialog.drive_title")}</h2>
      <div className="Card-details">{t("exportDialog.drive_details")}</div>
      <ToolButton
        className="Card-button"
        type="button"
        title={saving ? "Saving…" : t("exportDialog.drive_button")}
        aria-label={t("exportDialog.drive_button")}
        showAriaLabel={true}
        onClick={handleSave}
        disabled={saving}
      />
    </Card>
  );
};
```

Add the missing import at the top of `App.tsx`:

```typescript
import { Card } from "@excalidraw/excalidraw/components/Card";
import { ToolButton } from "@excalidraw/excalidraw/components/ToolButton";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import {
  driveBackedFileAtom,
  driveSyncStatusAtom,
  type DriveBackedFile,
} from "./app-jotai";
import { GoogleAuthService } from "./data/googleAuth";
import { GoogleDriveManager } from "./data/googleDrive";
```

> Note: merge with any imports added in Task 4 — don't duplicate.

- [ ] **Step 4: Typecheck**

```bash
yarn test:typecheck
```

- [ ] **Step 5: Commit**

```bash
git add excalidraw-app/App.tsx packages/excalidraw/locales/en.json
git commit -m "feat(drive): add Save to Google Drive card in Save to… dialog"
```

---

## Task 8: Account section in main menu

**Files:**

- Modify: `excalidraw-app/components/AppMainMenu.tsx`

- [ ] **Step 1: Update `AppMainMenu.tsx`**

Add Drive auth state and sign-out to the menu. The Account section only appears when signed in.

```typescript
import React, { useCallback } from "react";
import {
  loginIcon,
  ExcalLogo,
  eyeIcon,
} from "@excalidraw/excalidraw/components/icons";
import { MainMenu } from "@excalidraw/excalidraw/index";
import { isDevEnv } from "@excalidraw/common";
import type { Theme } from "@excalidraw/element/types";
import { LanguageList } from "../app-language/LanguageList";
import { isExcalidrawPlusSignedUser } from "../app_constants";
import { saveDebugState } from "./DebugCanvas";
import { GoogleAuthService } from "../data/googleAuth";
import {
  driveBackedFileAtom,
  driveAuthAtom,
  appJotaiStore,
} from "../app-jotai";
import { useAtomValue } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";

export const AppMainMenu: React.FC<{
  onCollabDialogOpen: () => any;
  isCollaborating: boolean;
  isCollabEnabled: boolean;
  theme: Theme | "system";
  setTheme: (theme: Theme | "system") => void;
  refresh: () => void;
}> = React.memo((props) => {
  const storedAuth = GoogleAuthService.getStoredAuth();

  const handleSignOut = useCallback(() => {
    GoogleAuthService.signOut();
    appJotaiStore.set(driveBackedFileAtom, null);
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
      {storedAuth && (
        <>
          <MainMenu.Separator />
          <MainMenu.ItemCustom>
            <div
              style={{
                padding: "4px 12px",
                fontSize: 12,
                color: "var(--color-text-muted)",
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
```

- [ ] **Step 2: Typecheck**

```bash
yarn test:typecheck
```

- [ ] **Step 3: Commit**

```bash
git add excalidraw-app/components/AppMainMenu.tsx
git commit -m "feat(drive): add Account section to main menu when signed in"
```

---

## Task 9: Manual testing pass

Before building the Docker image, verify the feature end-to-end in the dev server.

- [ ] **Step 1: Start dev server**

```bash
yarn start
```

- [ ] **Step 2: Set your Google Client ID**

Add to `excalidraw-app/.env.development`:

```
VITE_APP_GOOGLE_CLIENT_ID=your-client-id-here
```

Restart the dev server after adding.

- [ ] **Step 3: Test Save to Drive**

1. Draw something on the canvas
2. Open main menu → Save to… → Google Drive
3. Confirm OAuth popup appears, sign in
4. Confirm status indicator shows "Saved to Drive ✓"
5. Make a change — status should show "Saving to Drive…" then "Saved to Drive ✓"

- [ ] **Step 4: Test Open from Drive**

1. Reload the page (confirm status indicator is gone)
2. Open main menu → Open → Open from Drive
3. Confirm your saved file appears in the list
4. Select it — canvas should restore and file should be Drive-backed again

- [ ] **Step 5: Test offline fallback**

1. With a Drive-backed file open, disable network in DevTools (Network tab → Offline)
2. Make a change
3. Confirm status shows "Out of sync with Drive"
4. Re-enable network, click Retry
5. Confirm status returns to "Saved to Drive ✓"

- [ ] **Step 6: Test sign out**

1. Open main menu — confirm email appears at bottom
2. Click "Sign out of Drive"
3. Confirm status indicator disappears
4. Confirm "Open from Drive" prompts sign-in again

- [ ] **Step 7: Run full test suite**

```bash
yarn test:app
```

Expected: all existing tests pass, new Drive tests pass.

---

## Task 10: Dockerfile and Cloud Run deployment

**Files:**

- Create: `Dockerfile`
- Create: `.dockerignore`

- [ ] **Step 1: Create `.dockerignore`**

```
node_modules
.git
.superpowers
dist
build
*.log
.env.local
.env.development
```

- [ ] **Step 2: Create `Dockerfile`**

```dockerfile
# Stage 1: Build
FROM node:20-alpine AS builder

ARG VITE_APP_GOOGLE_CLIENT_ID
ENV VITE_APP_GOOGLE_CLIENT_ID=$VITE_APP_GOOGLE_CLIENT_ID

WORKDIR /app
COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn ./.yarn
COPY packages ./packages
COPY excalidraw-app ./excalidraw-app

RUN yarn install --immutable
RUN yarn build

# Stage 2: Serve
FROM nginx:alpine

COPY --from=builder /app/excalidraw-app/build /usr/share/nginx/html

# SPA routing: serve index.html for all routes
RUN printf 'server {\n  listen 8080;\n  root /usr/share/nginx/html;\n  index index.html;\n  location / {\n    try_files $uri $uri/ /index.html;\n  }\n}\n' \
    > /etc/nginx/conf.d/default.conf

EXPOSE 8080
```

- [ ] **Step 3: Build the image locally to verify it works**

```bash
docker build \
  --build-arg VITE_APP_GOOGLE_CLIENT_ID=your-client-id \
  -t excalidraw-gdrive .
```

Expected: build completes, image created.

- [ ] **Step 4: Test the image locally**

```bash
docker run -p 8080:8080 excalidraw-gdrive
```

Open `http://localhost:8080` — app should load.

- [ ] **Step 5: Commit**

```bash
git add Dockerfile .dockerignore
git commit -m "feat(deploy): add Dockerfile for Cloud Run deployment"
```

- [ ] **Step 6: Push image to Google Artifact Registry**

One-time setup (run these in your terminal, not in the codebase):

```bash
# Authenticate
gcloud auth login
gcloud config set project YOUR_PROJECT_ID

# Create Artifact Registry repository (once)
gcloud artifacts repositories create excalidraw \
  --repository-format=docker \
  --location=us-central1

# Configure Docker to use gcloud credentials
gcloud auth configure-docker us-central1-docker.pkg.dev

# Tag and push
docker tag excalidraw-gdrive \
  us-central1-docker.pkg.dev/YOUR_PROJECT_ID/excalidraw/excalidraw-gdrive:latest

docker push \
  us-central1-docker.pkg.dev/YOUR_PROJECT_ID/excalidraw/excalidraw-gdrive:latest
```

- [ ] **Step 7: Deploy to Cloud Run**

```bash
gcloud run deploy excalidraw \
  --image us-central1-docker.pkg.dev/YOUR_PROJECT_ID/excalidraw/excalidraw-gdrive:latest \
  --region us-central1 \
  --allow-unauthenticated \
  --port 8080
```

Note the service URL from the output (e.g. `https://excalidraw-xxxxx-uc.a.run.app`).

- [ ] **Step 8: Add Cloud Run URL as OAuth redirect URI**

In Google Cloud Console → APIs & Services → Credentials → your OAuth Client ID:

- Add `https://excalidraw-xxxxx-uc.a.run.app` to **Authorised redirect URIs**
- Save

- [ ] **Step 9: Rebuild image with production client ID and redeploy**

```bash
docker build \
  --build-arg VITE_APP_GOOGLE_CLIENT_ID=your-production-client-id \
  -t excalidraw-gdrive .

docker tag excalidraw-gdrive \
  us-central1-docker.pkg.dev/YOUR_PROJECT_ID/excalidraw/excalidraw-gdrive:latest

docker push \
  us-central1-docker.pkg.dev/YOUR_PROJECT_ID/excalidraw/excalidraw-gdrive:latest

gcloud run deploy excalidraw \
  --image us-central1-docker.pkg.dev/YOUR_PROJECT_ID/excalidraw/excalidraw-gdrive:latest \
  --region us-central1 \
  --allow-unauthenticated \
  --port 8080
```

- [ ] **Step 10: Smoke test the production URL**

Open the Cloud Run URL in a browser. Test the full Drive sign-in and save flow.
