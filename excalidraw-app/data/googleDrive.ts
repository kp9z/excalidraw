/**
 * Google Drive save/load integration for excalidraw-app.
 *
 * Uses Google Identity Services (GIS) token model for auth and the Drive
 * REST API v3 directly via fetch. Scope: drive.file (files this app creates
 * or the user explicitly opens via the picker).
 *
 * All Drive state is local to this module — no imports from core library packages.
 */

// ---------------------------------------------------------------------------
// Inline type declarations for GIS (no @types packages required)
// ---------------------------------------------------------------------------

interface GISTokenResponse {
  access_token: string;
  expires_in: number;
  token_type: string;
  error?: string;
  error_description?: string;
}

interface GISTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    google: any;
  }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const DRIVE_LS_KEYS = {
  FILE_ID: "excalidraw-drive-file-id",
  FILE_NAME: "excalidraw-drive-file-name",
  LAST_SAVED: "excalidraw-drive-last-saved",
} as const;

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_API_BASE = "https://www.googleapis.com";
const TOKENINFO_URL = "https://www.googleapis.com/oauth2/v3/tokeninfo";

// ---------------------------------------------------------------------------
// Module-level auth state (in-memory only — never persisted)
// ---------------------------------------------------------------------------

let accessToken: string | null = null;
let tokenExpiresAt = 0;
let tokenEmail: string | null = null;
let tokenClient: GISTokenClient | null = null;
let pendingAuthResolve: ((value: { email: string }) => void) | null = null;
let pendingAuthReject: ((reason: Error) => void) | null = null;

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

export class GoogleDriveAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleDriveAuthError";
  }
}

export class GoogleDriveOfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleDriveOfflineError";
  }
}

class GoogleDrive404Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleDrive404Error";
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns true if an unexpired access token is currently held in memory.
 */
export function isConnected(): boolean {
  return accessToken !== null && Date.now() < tokenExpiresAt;
}

/**
 * Request a Google Drive access token.
 * On first call, shows the Google consent popup.
 * On subsequent calls within the same session, resolves immediately if token valid.
 * Throws GoogleDriveAuthError if the user denies or dismisses.
 */
export async function authorize(): Promise<{ email: string }> {
  if (isConnected()) {
    return { email: tokenEmail! };
  }

  return new Promise<{ email: string }>((resolve, reject) => {
    pendingAuthResolve = resolve;
    pendingAuthReject = reject;

    if (!tokenClient) {
      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID,
        scope: DRIVE_SCOPE,
        callback: (response: GISTokenResponse) => {
          if (response.error) {
            const err = new GoogleDriveAuthError(
              response.error_description || response.error,
            );
            pendingAuthReject?.(err);
            pendingAuthResolve = null;
            pendingAuthReject = null;
            return;
          }
          accessToken = response.access_token;
          // Subtract 60s buffer so we refresh before actual expiry
          tokenExpiresAt = Date.now() + (response.expires_in - 60) * 1000;

          fetchUserEmail()
            .then((email) => {
              tokenEmail = email;
              pendingAuthResolve?.({ email });
            })
            .catch(() => {
              tokenEmail = "";
              pendingAuthResolve?.({ email: "" });
            })
            .finally(() => {
              pendingAuthResolve = null;
              pendingAuthReject = null;
            });
        },
        error_callback: (error: { type: string; message?: string }) => {
          const err = new GoogleDriveAuthError(
            error.message || `Authorization failed: ${error.type}`,
          );
          pendingAuthReject?.(err);
          pendingAuthResolve = null;
          pendingAuthReject = null;
        },
      });
    }

    // Request token — shows popup if no prior consent, silently refreshes otherwise
    tokenClient.requestAccessToken({ prompt: "" });
  });
}

export interface SaveToDriveResult {
  fileId: string;
  fileName: string;
  wasRecovered?: boolean;
}

/**
 * Save serialized diagram content to Google Drive.
 * - Creates a new file when no currentFileId is provided.
 * - PATCHes the existing file when currentFileId is provided.
 * - If a 404 is received (file deleted externally), creates a new file and
 *   sets wasRecovered=true on the result.
 */
export async function saveToDrive(
  content: string,
  currentFileId?: string,
  fileName = "Untitled.excalidraw",
): Promise<SaveToDriveResult> {
  if (!navigator.onLine) {
    throw new GoogleDriveOfflineError("Offline — Drive is unavailable");
  }

  await ensureValidToken();

  if (currentFileId) {
    try {
      const result = await updateFile(currentFileId, content);
      return result;
    } catch (err) {
      if (err instanceof GoogleDrive404Error) {
        // File was deleted externally — create a new one
        const result = await createFile(content, fileName);
        return { ...result, wasRecovered: true };
      }
      throw err;
    }
  }

  return createFile(content, fileName);
}

/**
 * Download a previously saved Drive file by its stored file ID.
 * Returns the file content as a string.
 * Throws GoogleDriveOfflineError when offline.
 */
export async function openFromDrive(
  fileId: string,
): Promise<string> {
  if (!navigator.onLine) {
    throw new GoogleDriveOfflineError("Offline — Drive is unavailable");
  }

  await ensureValidToken();
  return downloadFile(fileId);
}

/**
 * Revoke the stored access token and clear all Drive state.
 * Does not modify the canvas.
 */
export function disconnect(): void {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    window.google.accounts.oauth2.revoke(accessToken, () => {});
  }
  accessToken = null;
  tokenExpiresAt = 0;
  tokenEmail = null;
  tokenClient = null;
  localStorage.removeItem(DRIVE_LS_KEYS.FILE_ID);
  localStorage.removeItem(DRIVE_LS_KEYS.FILE_NAME);
  localStorage.removeItem(DRIVE_LS_KEYS.LAST_SAVED);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function ensureValidToken(): Promise<void> {
  if (!isConnected()) {
    await authorize();
  }
}

async function fetchUserEmail(): Promise<string> {
  const resp = await fetch(
    `${TOKENINFO_URL}?access_token=${encodeURIComponent(accessToken!)}`,
  );
  if (!resp.ok) {
    return "";
  }
  const data = (await resp.json()) as { email?: string };
  return data.email ?? "";
}

async function fetchWithAuth(
  url: string,
  options: RequestInit,
  retried = false,
): Promise<Response> {
  const resp = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers as Record<string, string>),
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (resp.status === 401 && !retried) {
    // Token expired — re-authorize and retry once
    await authorize();
    return fetchWithAuth(url, options, true);
  }

  if (resp.status === 404) {
    throw new GoogleDrive404Error("Drive file not found");
  }

  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error(`Drive API error ${resp.status}: ${body}`);
  }

  return resp;
}

async function createFile(
  content: string,
  fileName: string,
): Promise<{ fileId: string; fileName: string }> {
  const boundary = "excalidraw_drive_upload_boundary";
  const metadata = JSON.stringify({
    name: fileName,
    mimeType: "application/octet-stream",
  });

  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadata,
    `--${boundary}`,
    "Content-Type: application/octet-stream",
    "",
    content,
    `--${boundary}--`,
  ].join("\r\n");

  const resp = await fetchWithAuth(
    `${DRIVE_API_BASE}/upload/drive/v3/files?uploadType=multipart&fields=id%2Cname`,
    {
      method: "POST",
      headers: {
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  const data = (await resp.json()) as { id: string; name: string };
  return { fileId: data.id, fileName: data.name };
}

async function updateFile(
  fileId: string,
  content: string,
): Promise<{ fileId: string; fileName: string }> {
  const resp = await fetchWithAuth(
    `${DRIVE_API_BASE}/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id%2Cname`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/octet-stream",
      },
      body: content,
    },
  );

  const data = (await resp.json()) as { id: string; name: string };
  return { fileId: data.id, fileName: data.name };
}

async function downloadFile(fileId: string): Promise<string> {
  const resp = await fetchWithAuth(
    `${DRIVE_API_BASE}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { method: "GET" },
  );
  return resp.text();
}
