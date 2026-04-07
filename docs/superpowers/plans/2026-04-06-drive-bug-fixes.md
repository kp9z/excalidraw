# Drive Save/Load Bug Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all 10 Critical and High Drive save/load bugs (C1–C4, H1–H6) identified in `docs/data-sync-bug.md`.

**Architecture:** 9 targeted tasks across 6 files — pure logic fixes in the service layer first (Tasks 1–3), then component-level fixes (Tasks 4–6), then App.tsx wiring (Tasks 7–9). Each task is independently testable and committable.

**Tech Stack:** TypeScript, React, Jotai atoms (`appJotaiStore`), Lodash `debounce`, Vitest + @testing-library/react (jsdom)

---

## File Map

| File | Changes |
| --- | --- |
| `excalidraw-app/data/googleDrive.ts` | H3: wrap `driveRequest` with 15s AbortController timeout |
| `excalidraw-app/data/googleAuth.ts` | H2: singleton `_refreshPromise`; H5: `handleOAuthCallback` posts error, `signIn` handles it |
| `excalidraw-app/components/DriveFilePicker.tsx` | C2: remove atom sets; C3: add `cancelDriveSave` prop; C4: JSON validate |
| `excalidraw-app/components/JSONOpenDialog.tsx` | C2: set atoms after `updateScene`; thread `cancelDriveSave` to `DriveFilePicker` |
| `excalidraw-app/components/DriveStatusIndicator.tsx` | C1: accept `getContent` prop; use it in retry |
| `excalidraw-app/components/AppMainMenu.tsx` | H4: accept `cancelDriveSave` prop; call it first in `handleSignOut` |
| `excalidraw-app/App.tsx` | C1: create `getContent` callback; H1: expand beforeUnload; H4: pass `cancelDriveSave`; H6: `notifyRef` for file recreation |
| `excalidraw-app/tests/googleDrive.test.ts` | Add H3 timeout tests |
| `excalidraw-app/tests/googleAuth.test.ts` | Add H2 refresh lock test; H5 callback tests |
| `excalidraw-app/tests/DriveFilePicker.test.tsx` | New — C2, C3, C4 |
| `excalidraw-app/tests/DriveStatusIndicator.test.tsx` | New — C1 |

---

## Task 1: H3 — Fetch timeout in `driveRequest`

**Files:**

- Modify: `excalidraw-app/data/googleDrive.ts:7-24`
- Test: `excalidraw-app/tests/googleDrive.test.ts`

- [ ] **Step 1: Write failing tests**

Add to the bottom of `excalidraw-app/tests/googleDrive.test.ts`:

```ts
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
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
yarn vitest run excalidraw-app/tests/googleDrive.test.ts
```

Expected: the two new tests FAIL (`DRIVE_TIMEOUT` not thrown; timeout not cleared).

- [ ] **Step 3: Implement the fix**

Replace the `driveRequest` function in `excalidraw-app/data/googleDrive.ts` (lines 7–24):

```ts
async function driveRequest(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  const token = await GoogleAuthService.getAccessToken();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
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
  } catch (err: any) {
    if (err.name === "AbortError") {
      throw new Error("DRIVE_TIMEOUT");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
yarn vitest run excalidraw-app/tests/googleDrive.test.ts
```

Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add excalidraw-app/data/googleDrive.ts excalidraw-app/tests/googleDrive.test.ts
git commit -m "fix(drive): add 15s AbortController timeout to driveRequest (H3)"
```

---

## Task 2: H2 — Singleton refresh promise

**Files:**

- Modify: `excalidraw-app/data/googleAuth.ts:92-97`
- Test: `excalidraw-app/tests/googleAuth.test.ts`

- [ ] **Step 1: Write failing test**

Add to `excalidraw-app/tests/googleAuth.test.ts`:

```ts
describe("H2 — singleton refresh promise", () => {
  beforeEach(() => {
    vi.resetModules(); // ensure _refreshPromise starts null for each test
    localStorage.clear();
    vi.stubEnv("VITE_APP_GOOGLE_CLIENT_ID", "test-client-id");
    // store an expired token + refresh token
    localStorage.setItem("gdrive_access_token", "old-token");
    localStorage.setItem("gdrive_refresh_token", "refresh-tok");
    localStorage.setItem("gdrive_token_expiry", String(Date.now() - 1000));
    localStorage.setItem("gdrive_email", "user@test.com");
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
```

Note: the localStorage keys must match `STORAGE_KEYS` from `app_constants`. Verify the exact key names used in `googleAuth.ts` (`gdrive_access_token`, etc.) match what you use above; if they differ, import `STORAGE_KEYS` from `../app_constants` and use those constants in the test setup.

- [ ] **Step 2: Run test to confirm it fails**

```bash
yarn vitest run excalidraw-app/tests/googleAuth.test.ts
```

Expected: new test FAILS (`fetchMock` called 3 times, not 1).

- [ ] **Step 3: Implement the fix**

Add a module-level variable above the `GoogleAuthService` object in `excalidraw-app/data/googleAuth.ts` (after the imports, before `export const GoogleAuthService`):

```ts
let _refreshPromise: Promise<string> | null = null;
```

Replace the `getAccessToken` method (lines 92–97):

```ts
async getAccessToken(): Promise<string> {
  if (!this.isTokenExpired()) {
    return this.getStoredAuth()!.accessToken;
  }
  if (!_refreshPromise) {
    _refreshPromise = this.refreshAccessToken().finally(() => {
      _refreshPromise = null;
    });
  }
  return _refreshPromise;
},
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
yarn vitest run excalidraw-app/tests/googleAuth.test.ts
```

Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add excalidraw-app/data/googleAuth.ts excalidraw-app/tests/googleAuth.test.ts
git commit -m "fix(drive): deduplicate concurrent token refreshes with singleton promise (H2)"
```

---

## Task 3: H5 — OAuth error forwarding

**Files:**

- Modify: `excalidraw-app/data/googleAuth.ts:165-193, 240-254`
- Test: `excalidraw-app/tests/googleAuth.test.ts`

- [ ] **Step 1: Write failing tests**

Add to `excalidraw-app/tests/googleAuth.test.ts`:

```ts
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
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
yarn vitest run excalidraw-app/tests/googleAuth.test.ts
```

Expected: new tests FAIL (error path not handled, close not called on error).

- [ ] **Step 3: Implement the fix — `handleOAuthCallback`**

Replace `handleOAuthCallback` in `excalidraw-app/data/googleAuth.ts` (lines 240–254):

```ts
handleOAuthCallback(): void {
  if (!window.opener) {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  if (error) {
    window.opener.postMessage(
      {
        type: "gdrive-auth-error",
        error,
        description: params.get("error_description"),
      },
      window.location.origin,
    );
    window.close();
    return;
  }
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
```

- [ ] **Step 4: Implement the fix — `signIn` message handler**

In `excalidraw-app/data/googleAuth.ts`, inside the `signIn` method, locate the `onMessage` handler (around line 165). Add the `gdrive-auth-error` case **before** the existing `gdrive-auth-code` check:

```ts
const onMessage = async (event: MessageEvent) => {
  if (event.origin !== window.location.origin) {
    return;
  }
  // H5: handle auth errors from the popup
  if (event.data?.type === "gdrive-auth-error") {
    window.removeEventListener("message", onMessage);
    clearInterval(pollTimer);
    popup?.close();
    reject(
      new Error(event.data.description ?? event.data.error ?? "Sign-in failed"),
    );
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
    console.error("[Drive] exchangeCode error:", err);
    reject(err);
  }
};
```

- [ ] **Step 5: Run tests to confirm they pass**

```bash
yarn vitest run excalidraw-app/tests/googleAuth.test.ts
```

Expected: all tests PASS.

- [ ] **Step 6: Commit**

```bash
git add excalidraw-app/data/googleAuth.ts excalidraw-app/tests/googleAuth.test.ts
git commit -m "fix(drive): forward OAuth error params from popup to opener (H5)"
```

---

## Task 4: C3 + C4 — Cancel debounce + JSON validation in `DriveFilePicker`

**Files:**

- Modify: `excalidraw-app/components/DriveFilePicker.tsx`
- Create: `excalidraw-app/tests/DriveFilePicker.test.tsx`

- [ ] **Step 1: Create test file with failing tests**

Create `excalidraw-app/tests/DriveFilePicker.test.tsx`:

```tsx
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

vi.mock("../app-jotai", () => ({
  driveBackedFileAtom: Symbol("driveBackedFileAtom"),
  driveSyncStatusAtom: Symbol("driveSyncStatusAtom"),
  appJotaiStore: { set: vi.fn(), get: vi.fn() },
}));

async function renderPicker(
  overrides: {
    onContentLoaded?: jest.Mock;
    onClose?: jest.Mock;
    onError?: jest.Mock;
    cancelDriveSave?: jest.Mock;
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

    await waitFor(() => expect(onContentLoaded).toHaveBeenCalled());
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
yarn vitest run excalidraw-app/tests/DriveFilePicker.test.tsx
```

Expected: tests FAIL (no `cancelDriveSave` prop; no JSON validation).

- [ ] **Step 3: Implement C3 + C4 in `DriveFilePicker.tsx`**

Replace the full contents of `excalidraw-app/components/DriveFilePicker.tsx`:

```tsx
import React, { useEffect, useState } from "react";

import { GoogleDriveManager, type DriveFile } from "../data/googleDrive";

type DriveFileRef = { fileId: string; fileName: string };

type Props = {
  cancelDriveSave: () => void;
  onContentLoaded: (content: string, driveFile: DriveFileRef) => Promise<void>;
  onClose: () => void;
  onError: (message: string) => void;
};

export const DriveFilePicker: React.FC<Props> = ({
  cancelDriveSave,
  onContentLoaded,
  onClose,
  onError,
}) => {
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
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
    cancelDriveSave(); // C3: cancel any pending auto-save before switching files
    setPicking(file.id);
    try {
      const content = await GoogleDriveManager.loadFile(file.id);

      // C4: validate JSON shape before handing off
      try {
        const parsed = JSON.parse(content);
        if (!parsed.elements && !parsed.type) {
          throw new Error("invalid shape");
        }
      } catch {
        onError(
          "This file appears to be corrupted or is not a valid Excalidraw file.",
        );
        return;
      }

      await onContentLoaded(content, { fileId: file.id, fileName: file.name }); // C2
      onClose();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setPicking(null);
    }
  };

  if (loading) {
    return (
      <p style={{ padding: 16, color: "var(--color-muted)" }}>
        Loading your Drive files…
      </p>
    );
  }

  if (files.length === 0) {
    return (
      <p style={{ padding: 16, color: "var(--color-muted)" }}>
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
                color: "var(--color-muted)",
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

- [ ] **Step 4: Run tests to confirm they pass**

```bash
yarn vitest run excalidraw-app/tests/DriveFilePicker.test.tsx
```

Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add excalidraw-app/components/DriveFilePicker.tsx excalidraw-app/tests/DriveFilePicker.test.tsx
git commit -m "fix(drive): cancel pending save and validate JSON on file pick (C3, C4)"
```

---

## Task 5: C2 — Atom updates after `updateScene` in `JSONOpenDialog`

**Files:**

- Modify: `excalidraw-app/components/JSONOpenDialog.tsx:95-132, 141`
- Test: `excalidraw-app/tests/DriveFilePicker.test.tsx` (add test)

- [ ] **Step 1: Write failing test**

Add to `excalidraw-app/tests/DriveFilePicker.test.tsx` (inside a new describe block):

```ts
describe("C2 — DriveFilePicker does not set atoms directly", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not call appJotaiStore.set when a file is picked", async () => {
    const { appJotaiStore } = await import("../app-jotai");
    const { GoogleDriveManager } = await renderPicker({});
    (GoogleDriveManager.loadFile as any).mockResolvedValue(
      '{"type":"excalidraw","elements":[]}',
    );

    fireEvent.click(screen.getByText("diagram.excalidraw"));

    await waitFor(() =>
      expect((vi.mocked(appJotaiStore).set as any).mock.calls.length).toBe(0),
    );
  });
});
```

- [ ] **Step 2: Run test to confirm it fails**

```bash
yarn vitest run excalidraw-app/tests/DriveFilePicker.test.tsx
```

Expected: new test FAILS (`appJotaiStore.set` is called by the current code).

- [ ] **Step 3: Implement C2 — update `JSONOpenDialog.tsx`**

In `excalidraw-app/components/JSONOpenDialog.tsx`, make three changes:

**3a.** Add imports at the top of the file (after existing imports):

```ts
import {
  appJotaiStore,
  driveBackedFileAtom,
  driveSyncStatusAtom,
} from "../app-jotai";
```

**3b.** Add `cancelDriveSave` to the component props. `JSONOpenDialog` currently has no props — add them:

```ts
export const JSONOpenDialog: React.FC<{ cancelDriveSave: () => void }> = ({
  cancelDriveSave,
}) => {
```

**3c.** Change `handleDriveContentLoaded` signature and add atom sets after `updateScene`:

```ts
const handleDriveContentLoaded = async (
  content: string,
  driveFile: { fileId: string; fileName: string },
) => {
  let data: Awaited<ReturnType<typeof loadFromBlob>>;
  try {
    const blob = new Blob([content], { type: "application/json" });
    data = await loadFromBlob(blob, null, elements);
  } catch (err: any) {
    setDriveError(err.message);
    return; // atoms NOT set — old file stays active
  }

  if (
    elements.length > 0 &&
    !(await openConfirmModal({
      title: t("overwriteConfirm.modal.loadFromFile.title"),
      actionLabel: t("overwriteConfirm.modal.loadFromFile.button"),
      color: "warning",
      description: (
        <Trans
          i18nKey="overwriteConfirm.modal.loadFromFile.description"
          bold={(text) => <strong>{text}</strong>}
          br={() => <br />}
        />
      ),
    }))
  ) {
    return;
  }

  if (data.files && Object.keys(data.files).length > 0) {
    excalidrawAPI?.addFiles(Object.values(data.files));
  }
  excalidrawAPI?.updateScene({
    elements: data.elements,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    appState: data.appState as any,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });

  // C2: set atoms only after scene update succeeds
  appJotaiStore.set(driveBackedFileAtom, driveFile);
  appJotaiStore.set(driveSyncStatusAtom, "saved");
};
```

**3d.** Thread `cancelDriveSave` to `DriveFilePicker` in the render:

```tsx
<DriveFilePicker
  cancelDriveSave={cancelDriveSave}
  onContentLoaded={handleDriveContentLoaded}
  onClose={handleClose}
  onError={setDriveError}
/>
```

- [ ] **Step 4: Fix the `<JSONOpenDialog />` call site in `App.tsx`**

In `excalidraw-app/App.tsx`, find the `<JSONOpenDialog />` usage (line ~1265) and add the prop:

```tsx
<JSONOpenDialog cancelDriveSave={() => driveSaveDebounced.cancel()} />
```

- [ ] **Step 5: Run all Drive tests**

```bash
yarn vitest run excalidraw-app/tests/DriveFilePicker.test.tsx excalidraw-app/tests/googleDrive.test.ts excalidraw-app/tests/googleAuth.test.ts
```

Expected: all tests PASS.

- [ ] **Step 6: Commit**

```bash
git add excalidraw-app/components/JSONOpenDialog.tsx excalidraw-app/components/DriveFilePicker.tsx excalidraw-app/App.tsx excalidraw-app/tests/DriveFilePicker.test.tsx
git commit -m "fix(drive): set Drive atoms only after updateScene succeeds (C2)"
```

---

## Task 6: C1 — Retry with live scene content

**Files:**

- Modify: `excalidraw-app/components/DriveStatusIndicator.tsx`
- Modify: `excalidraw-app/App.tsx`
- Create: `excalidraw-app/tests/DriveStatusIndicator.test.tsx`

- [ ] **Step 1: Write failing test**

Create `excalidraw-app/tests/DriveStatusIndicator.test.tsx`:

```tsx
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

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
```

- [ ] **Step 2: Run test to confirm it fails**

```bash
yarn vitest run excalidraw-app/tests/DriveStatusIndicator.test.tsx
```

Expected: FAIL (no `getContent` prop on `DriveStatusIndicator`).

- [ ] **Step 3: Implement fix in `DriveStatusIndicator.tsx`**

Replace the full file `excalidraw-app/components/DriveStatusIndicator.tsx`:

```tsx
import React from "react";

import {
  useAtomValue,
  driveBackedFileAtom,
  driveSyncStatusAtom,
  appJotaiStore,
} from "../app-jotai";

import { GoogleDriveManager } from "../data/googleDrive";

import type { DriveSyncStatus } from "../app-jotai";

const STATUS_LABELS: Record<DriveSyncStatus, string> = {
  idle: "",
  saving: "Saving to Drive…",
  saved: "Saved to Drive ✓",
  "out-of-sync": "Out of sync with Drive",
};

type Props = {
  getContent: () => string;
};

export const DriveStatusIndicator: React.FC<Props> = ({ getContent }) => {
  const driveFile = useAtomValue(driveBackedFileAtom);
  const status = useAtomValue(driveSyncStatusAtom);

  const handleRetry = async () => {
    const file = appJotaiStore.get(driveBackedFileAtom);
    if (!file) {
      return;
    }
    appJotaiStore.set(driveSyncStatusAtom, "saving");
    try {
      const content = getContent(); // C1: serialize live scene, not stale atom
      await GoogleDriveManager.updateFile(file.fileId, content);
      appJotaiStore.set(driveSyncStatusAtom, "saved");
    } catch {
      appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
    }
  };

  if (!driveFile || status === "idle") {
    return null;
  }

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
        border: "1px solid var(--color-border-outline-variant)",
        zIndex: 10,
      }}
    >
      <span
        style={{
          color:
            status === "out-of-sync"
              ? "var(--color-warning)"
              : status === "saved"
              ? "var(--color-success)"
              : "var(--color-muted)",
        }}
      >
        {STATUS_LABELS[status]}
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
            color: "var(--color-primary)",
          }}
        >
          Retry
        </button>
      )}
    </div>
  );
};
```

- [ ] **Step 4: Update the `<DriveStatusIndicator />` call site in `App.tsx`**

In `excalidraw-app/App.tsx`, near the `excalidrawAPI` and `errorMessage` declarations (~line 470), add the `getContent` callback after those declarations:

```ts
const getContent = useCallback((): string => {
  if (!excalidrawAPI) {
    return "";
  }
  return serializeAsJSON(
    excalidrawAPI.getSceneElementsIncludingDeleted(),
    excalidrawAPI.getAppState(),
    excalidrawAPI.getFiles(),
    "local",
  );
}, [excalidrawAPI]);
```

Then update the render site (~line 1263):

```tsx
<DriveStatusIndicator getContent={getContent} />
```

- [ ] **Step 5: Run tests**

```bash
yarn vitest run excalidraw-app/tests/DriveStatusIndicator.test.tsx
```

Expected: PASS.

- [ ] **Step 6: Typecheck**

```bash
yarn test:typecheck
```

Expected: no new errors.

- [ ] **Step 7: Commit**

```bash
git add excalidraw-app/components/DriveStatusIndicator.tsx excalidraw-app/App.tsx excalidraw-app/tests/DriveStatusIndicator.test.tsx
git commit -m "fix(drive): retry uses live scene content instead of stale cached atom (C1)"
```

---

## Task 7: H4 — Cancel debounce on sign-out

**Files:**

- Modify: `excalidraw-app/components/AppMainMenu.tsx`
- Modify: `excalidraw-app/App.tsx`

No new test file needed — this is a one-line ordering fix. The behavior is: the debounce fires post-sign-out only if `driveBackedFileAtom` is non-null, so cancelling first is the safe guard.

- [ ] **Step 1: Update `AppMainMenu.tsx`**

In `excalidraw-app/components/AppMainMenu.tsx`, add `cancelDriveSave` to the props type and call it first in `handleSignOut`:

**Props type** (replace the existing props interface):

```ts
export const AppMainMenu: React.FC<{
  onCollabDialogOpen: () => any;
  isCollaborating: boolean;
  isCollabEnabled: boolean;
  theme: Theme | "system";
  setTheme: (theme: Theme | "system") => void;
  refresh: () => void;
  cancelDriveSave: () => void;
}> = React.memo((props) => {
```

**`handleSignOut`** (replace existing):

```ts
const handleSignOut = useCallback(() => {
  props.cancelDriveSave(); // H4: cancel before mutating any state
  GoogleAuthService.signOut();
  appJotaiStore.set(driveBackedFileAtom, null);
  appJotaiStore.set(driveSyncStatusAtom, "idle");
  localStorage.removeItem(STORAGE_KEYS.GDRIVE_BACKED_FILE);
  props.refresh();
}, [props]);
```

- [ ] **Step 2: Update `<AppMainMenu>` call site in `App.tsx`**

In `excalidraw-app/App.tsx`, find the `<AppMainMenu` render block (~line 1181) and add the prop:

```tsx
<AppMainMenu
  onCollabDialogOpen={onCollabDialogOpen}
  isCollaborating={isCollaborating}
  isCollabEnabled={!isCollabDisabled}
  theme={appTheme}
  setTheme={(theme) => setAppTheme(theme)}
  refresh={() => forceRefresh((prev) => !prev)}
  cancelDriveSave={() => driveSaveDebounced.cancel()}
/>
```

- [ ] **Step 3: Typecheck**

```bash
yarn test:typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add excalidraw-app/components/AppMainMenu.tsx excalidraw-app/App.tsx
git commit -m "fix(drive): cancel pending debounced save on sign-out (H4)"
```

---

## Task 8: H1 — Expanded `beforeUnload` guard

**Files:**

- Modify: `excalidraw-app/App.tsx:777-849`

The `beforeUnload` guard currently only fires on `"out-of-sync"`. Two new cases to cover:

- **`"saving"`** — request is in-flight; closing the tab would abort it
- **pending debounce** — user typed within the last 2s but the save hasn't fired yet

Lodash `debounce` does not expose `.pending()`. Use a `useRef` boolean tracked alongside the debounce call and reset.

- [ ] **Step 1: Add `driveSavePendingRef` in `App.tsx`**

Near the `driveSaveDebounced` declaration (~line 777), add a ref **before** the `useMemo`:

```ts
const driveSavePendingRef = useRef(false);
```

- [ ] **Step 2: Set `driveSavePendingRef` to `true` in `onChange`**

In `excalidraw-app/App.tsx`, find the `onChange` call site that invokes `driveSaveDebounced` (~line 892–894):

```ts
if (appJotaiStore.get(driveBackedFileAtom)) {
  driveSavePendingRef.current = true; // H1: track pending state
  driveSaveDebounced(elements, appState, files);
}
```

- [ ] **Step 3: Set `driveSavePendingRef` to `false` at the top of the debounce body**

Inside `driveSaveDebounced`'s async function, as the very first line (before the `driveFile` check, ~line 785):

```ts
debounce(
  async (
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => {
    driveSavePendingRef.current = false; // H1: debounce fired, no longer pending
    const driveFile = appJotaiStore.get(driveBackedFileAtom);
    // ... rest unchanged
```

- [ ] **Step 4: Reset ref in the cancel `useEffect`**

Find the existing `useEffect` that cancels the debounce on unmount (~line 821–823). Update it:

```ts
useEffect(() => {
  return () => {
    driveSavePendingRef.current = false;
    driveSaveDebounced.cancel();
  };
}, [driveSaveDebounced]);
```

- [ ] **Step 5: Expand the `beforeUnload` handler**

Find the `beforeUnload` `useEffect` (~line 839–849). Replace the handler function body:

```ts
const handler = (event: BeforeUnloadEvent) => {
  const status = appJotaiStore.get(driveSyncStatusAtom);
  const hasDriveFile = !!appJotaiStore.get(driveBackedFileAtom);
  if (
    hasDriveFile &&
    (status === "out-of-sync" ||
      status === "saving" ||
      driveSavePendingRef.current)
  ) {
    event.preventDefault();
    event.returnValue =
      "Your drawing hasn't synced to Google Drive. Changes are saved locally.";
  }
};
```

- [ ] **Step 6: Typecheck**

```bash
yarn test:typecheck
```

Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add excalidraw-app/App.tsx
git commit -m "fix(drive): warn on tab close when save is in-flight or pending (H1)"
```

---

## Task 9: H6 — Notify user on silent file recreation

**Files:**

- Modify: `excalidraw-app/App.tsx:795-810`

When `updateFile` gets a 404, the code silently auto-creates a new file. The user needs to know their original file's revision history is gone.

- [ ] **Step 1: Add `notifyRef` in `App.tsx`**

Near the `errorMessage` / `setErrorMessage` state declaration (~line 472), add:

```ts
const notifyRef = useRef<(msg: string) => void>(() => {});
```

Then, in the component body where `setErrorMessage` is in scope (right after the `useState` call), keep the ref current:

```ts
notifyRef.current = setErrorMessage;
```

Place this line **outside** of any `useCallback` or `useMemo` — it runs on every render, which is intentional and safe since `setErrorMessage` is a stable React state setter.

- [ ] **Step 2: Add notification in the FILE_NOT_FOUND recovery block**

Find the `FILE_NOT_FOUND` catch block in `driveSaveDebounced` (~line 796–810):

```ts
if (err.message === "FILE_NOT_FOUND") {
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
    appJotaiStore.set(driveSyncStatusAtom, "saved");
    // H6: surface the silent recovery so the user isn't surprised
    notifyRef.current(
      `Your Drive file "${driveFile.fileName}" was deleted externally. A new copy has been created.`,
    );
  } catch {
    appJotaiStore.set(driveSyncStatusAtom, "out-of-sync");
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
yarn test:typecheck
```

Expected: no errors.

- [ ] **Step 4: Run all Drive tests**

```bash
yarn vitest run excalidraw-app/tests/googleAuth.test.ts excalidraw-app/tests/googleDrive.test.ts excalidraw-app/tests/DriveFilePicker.test.tsx excalidraw-app/tests/DriveStatusIndicator.test.tsx
```

Expected: all PASS.

- [ ] **Step 5: Run full test suite**

```bash
yarn test:app
```

Expected: no regressions.

- [ ] **Step 6: Commit**

```bash
git add excalidraw-app/App.tsx
git commit -m "fix(drive): notify user when deleted Drive file is silently recreated (H6)"
```

---

## Self-Review

### Spec coverage check

| Spec requirement                       | Task   |
| -------------------------------------- | ------ |
| H3 — fetch timeout                     | Task 1 |
| H2 — singleton refresh                 | Task 2 |
| H5 — OAuth error forwarding            | Task 3 |
| C3 — cancel debounce on pick           | Task 4 |
| C4 — JSON validation                   | Task 4 |
| C2 — atoms after updateScene           | Task 5 |
| C1 — retry with live content           | Task 6 |
| H4 — cancel debounce on sign-out       | Task 7 |
| H1 — beforeUnload for saving + pending | Task 8 |
| H6 — notify on file recreation         | Task 9 |

All 10 spec requirements covered. ✓

### Dependency order

Tasks 4 and 5 both touch `DriveFilePicker.tsx`. Task 4 establishes the new prop signature (`cancelDriveSave`, updated `onContentLoaded`); Task 5 updates `JSONOpenDialog` to match. Run them in order — Task 5 will fail TypeScript if Task 4 hasn't landed yet.

Task 6 adds the `getContent` prop to `DriveStatusIndicator` and wires it in `App.tsx`. Task 5 also edits `App.tsx` (the `JSONOpenDialog` call site). These are different lines — no conflict, but run sequentially to avoid accidental overwrites.

Tasks 7–9 all edit `App.tsx`. Run them in order.
