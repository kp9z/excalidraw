import { GoogleAuthService } from "./googleAuth";

const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const EXCALIDRAW_FOLDER_NAME = "Excalidraw";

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
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("DRIVE_TIMEOUT");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export type DriveFile = {
  id: string;
  name: string;
  modifiedTime: string;
};

export const GoogleDriveManager = {
  async getOrCreateFolder(): Promise<string> {
    // Search for existing Excalidraw folder
    const params = new URLSearchParams({
      spaces: "drive",
      fields: "files(id)",
      q: `mimeType='application/vnd.google-apps.folder' and name='${EXCALIDRAW_FOLDER_NAME}' and trashed=false`,
    });
    const listRes = await driveRequest(`${DRIVE_FILES_URL}?${params}`);
    if (!listRes.ok) {
      throw new Error(`Drive folder search failed: ${listRes.status}`);
    }
    const listData = await listRes.json();
    if (listData.files?.length > 0) {
      return listData.files[0].id as string;
    }

    // Create the folder
    const createRes = await driveRequest(DRIVE_FILES_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: EXCALIDRAW_FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Drive folder create failed: ${createRes.status}`);
    }
    const folder = await createRes.json();
    return folder.id as string;
  },

  async createFile(fileName: string, content: string): Promise<string> {
    const folderId = await this.getOrCreateFolder();
    const boundary =
      "excalidraw_" + Math.random().toString(36).slice(2, 10);
    const metadata = JSON.stringify({
      name: fileName,
      parents: [folderId],
    });
    const body = [
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      metadata,
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      content,
      `--${boundary}--`,
    ].join("\r\n");

    const res = await driveRequest(`${DRIVE_UPLOAD_URL}?uploadType=multipart`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(`Drive create failed: ${res.status} – ${body.error?.message ?? JSON.stringify(body)}`);
    }
    const data = await res.json();
    if (!data.id) {
      throw new Error("Drive create failed: response missing id field");
    }
    return data.id;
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
    if (res.status === 404) {
      throw new Error("FILE_NOT_FOUND");
    }
    if (!res.ok) {
      throw new Error(`Drive load failed: ${res.status}`);
    }
    return res.text();
  },

  async listFiles(): Promise<DriveFile[]> {
    const folderId = await this.getOrCreateFolder();
    const params = new URLSearchParams({
      spaces: "drive",
      fields: "files(id,name,modifiedTime)",
      q: `'${folderId}' in parents and name contains '.excalidraw' and trashed=false`,
      orderBy: "modifiedTime desc",
    });
    const res = await driveRequest(`${DRIVE_FILES_URL}?${params}`);
    if (!res.ok) {
      throw new Error(`Drive list failed: ${res.status}`);
    }
    const data = await res.json();
    return (data.files ?? []) as DriveFile[];
  },
};
