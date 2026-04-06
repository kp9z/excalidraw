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
