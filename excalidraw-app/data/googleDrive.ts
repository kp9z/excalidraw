import { GoogleAuthService } from "./googleAuth";

const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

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
  async createFile(fileName: string, content: string): Promise<string> {
    const metadata = JSON.stringify({ name: fileName, parents: ["appDataFolder"] });
    const form = new FormData();
    form.append("metadata", new Blob([metadata], { type: "application/json" }));
    form.append("file", new Blob([content], { type: "application/json" }));

    const res = await driveRequest(`${DRIVE_UPLOAD_URL}?uploadType=multipart`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      throw new Error(`Drive create failed: ${res.status}`);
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
    return (data.files ?? []) as DriveFile[];
  },
};
