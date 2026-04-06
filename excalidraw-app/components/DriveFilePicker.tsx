import React, { useEffect, useState } from "react";
import { GoogleAuthService } from "../data/googleAuth";
import { GoogleDriveManager, type DriveFile } from "../data/googleDrive";
import { driveBackedFileAtom, driveSyncStatusAtom, appJotaiStore } from "../app-jotai";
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
      onFileLoaded(parsed.elements ?? [], parsed.appState ?? {}, parsed.files ?? {});
      onClose();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setPicking(null);
    }
  };

  if (loading) {
    return <p style={{ padding: 16, color: "var(--color-muted)" }}>Loading your Drive files…</p>;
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
            <span style={{ marginLeft: 8, color: "var(--color-muted)", fontSize: 11 }}>
              {new Date(file.modifiedTime).toLocaleDateString()}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
};
