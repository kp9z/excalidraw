// eslint-disable-next-line no-restricted-imports
import {
  atom,
  Provider,
  useAtom,
  useAtomValue,
  useSetAtom,
  createStore,
  type PrimitiveAtom,
} from "jotai";
import { useLayoutEffect } from "react";

import { STORAGE_KEYS } from "./app_constants";

export const appJotaiStore = createStore();

export { atom, Provider, useAtom, useAtomValue, useSetAtom };

export const useAtomWithInitialValue = <
  T extends unknown,
  A extends PrimitiveAtom<T>,
>(
  atom: A,
  initialValue: T | (() => T),
) => {
  const [value, setValue] = useAtom(atom);

  useLayoutEffect(() => {
    if (typeof initialValue === "function") {
      // @ts-ignore
      setValue(initialValue());
    } else {
      setValue(initialValue);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return [value, setValue] as const;
};

export type DriveBackedFile = { fileId: string; fileName: string };
export type DriveSyncStatus = "idle" | "saving" | "saved" | "out-of-sync";

// Persisted to localStorage so Drive-backed state survives page refresh
function loadDriveBackedFile(): DriveBackedFile | null {
  try {
    if (typeof localStorage === "undefined") {
      return null;
    }
    const raw = localStorage.getItem(STORAGE_KEYS.GDRIVE_BACKED_FILE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export type DriveAuth = {
  accessToken: string;
  email: string;
  expiresAt: number;
};
export const driveBackedFileAtom = atom<DriveBackedFile | null>(
  loadDriveBackedFile(),
);
export const driveAuthAtom = atom<DriveAuth | null>(null);
export const driveSyncStatusAtom = atom<DriveSyncStatus>("idle");
export const driveLastContentAtom = atom<string>("");
