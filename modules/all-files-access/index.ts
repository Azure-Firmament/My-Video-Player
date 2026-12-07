import { NativeModule, requireNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

export type TransferMode = "copy" | "move";
export type TransferConflictPolicy = "replace" | "keepBoth" | "skip";
export type TransferProgressEvent = {
  operationId: string;
  currentName: string;
  fileIndex: number;
  fileCount: number;
  bytesDone: number;
  bytesTotal: number;
  copyFallback?: boolean;
};
export type PipAction = "previous" | "playPause" | "next";
export type PipActionEvent = { action: PipAction };
type TransferEvents = {
  onTransferProgress: (event: TransferProgressEvent) => void;
  onPipAction: (event: PipActionEvent) => void;
};
export type TransferResult = {
  success: boolean;
  cancelled: boolean;
  error?: string;
  done: Array<{ source: string; destination: string }>;
  skipped: Array<{ source: string; reason: string }>;
  failed: Array<{ source: string; error: string }>;
};

declare class AllFilesAccessNative extends NativeModule<TransferEvents> {
  isGranted(): boolean;
  configureLegacyPictureInPicture(enabled: boolean, width: number, height: number): void;
  setPipActions(isPlaying: boolean, hasPrevious: boolean, hasNext: boolean): void;
  clearPipActions(): void;
  openSettings(): Promise<void>;
  getStorageRoots(): string[];
  getStorageVolumes(): Promise<StorageVolume[]>;
  listFolders(path: string): Promise<StorageFolder[]>;
  createFolder(parentPath: string, name: string): Promise<CreateFolderResult>;
  renameEntry(path: string, newName: string): Promise<RenameEntryResult>;
  deleteEntries(paths: string[]): Promise<DeleteEntriesResult>;
  checkConflicts(sourcePaths: string[], destinationDir: string): Promise<string[]>;
  transferEntries(
    operationId: string,
    sourcePaths: string[],
    destinationDir: string,
    mode: TransferMode,
    conflictPolicy: TransferConflictPolicy,
  ): Promise<TransferResult>;
  cancelTransfer(operationId: string): boolean;
  listDirectory(path: string, extensions: string[]): Promise<AllFilesEntry[]>;
  getMediaMetadata(path: string, size: number, modifiedTime: number): Promise<NativeVideoMetadata>;
  captureVideoFrame(source: string, positionMs: number, baseName: string): Promise<ScreenshotCaptureResult>;
}

export type AllFilesEntry = { name: string; path: string; isDirectory: boolean; size: number; modificationTime: number };
export type NativeVideoMetadata = { duration: number; width: number; height: number; frameRate: number | null; thumbnailUri: string | null; cacheKey: string };
export type ScreenshotCaptureResult = { success: true; uri: string; fileName: string } | { success: false; error: string };
export type StorageVolume = { path: string; isPrimary: boolean; totalBytes: number; usedBytes: number };
export type StorageFolder = { name: string; path: string; folderCount: number };
export type FileOperationError = "invalid_name" | "exists" | "no_permission" | "failed";
export type CreateFolderResult =
  | { success: true; path: string; error: null }
  | { success: false; path: null; error: FileOperationError };
export type RenameEntryResult =
  | { success: true; newPath: string; error: null }
  | { success: false; newPath: null; error: FileOperationError };
export type DeleteEntryError = "is_directory" | "not_found" | "no_permission" | "failed";
export type DeleteEntriesResult = { deleted: string[]; failed: Array<{ path: string; error: DeleteEntryError }> };

function nativeModule(): AllFilesAccessNative {
  return requireNativeModule<AllFilesAccessNative>("AllFilesAccess");
}

export async function isAllFilesAccessGranted(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try { return nativeModule().isGranted(); } catch { return false; }
}

export function configureLegacyPictureInPicture(enabled: boolean, width: number, height: number): void {
  if (Platform.OS !== "android") return;
  try { nativeModule().configureLegacyPictureInPicture(enabled, Math.round(width), Math.round(height)); } catch { /* PiP is optional on unsupported devices. */ }
}

export function setPipActions(isPlaying: boolean, hasPrevious: boolean, hasNext: boolean): void {
  if (Platform.OS !== "android" || Number(Platform.Version) < 26) return;
  try { nativeModule().setPipActions(isPlaying, hasPrevious, hasNext); } catch { /* PiP actions are optional on unsupported devices. */ }
}

export function clearPipActions(): void {
  if (Platform.OS !== "android" || Number(Platform.Version) < 26) return;
  try { nativeModule().clearPipActions(); } catch { /* PiP actions are optional on unsupported devices. */ }
}

export async function getAllFilesStorageRoots(): Promise<string[]> {
  if (Platform.OS !== "android") return [];
  try { return nativeModule().getStorageRoots(); } catch { return []; }
}

export async function getStorageVolumes(): Promise<StorageVolume[]> {
  if (Platform.OS !== "android") return [];
  try { return await nativeModule().getStorageVolumes(); } catch { return []; }
}

export async function listFolders(path: string): Promise<StorageFolder[]> {
  if (Platform.OS !== "android") return [];
  try { return await nativeModule().listFolders(path); } catch { return []; }
}

export async function createFolder(parentPath: string, name: string): Promise<CreateFolderResult> {
  if (Platform.OS !== "android") return { success: false, path: null, error: "failed" };
  try { return await nativeModule().createFolder(parentPath, name); }
  catch { return { success: false, path: null, error: "failed" }; }
}

export async function renameEntry(path: string, newName: string): Promise<RenameEntryResult> {
  if (Platform.OS !== "android") return { success: false, newPath: null, error: "failed" };
  try { return await nativeModule().renameEntry(path, newName); }
  catch { return { success: false, newPath: null, error: "failed" }; }
}

export async function deleteEntries(paths: string[]): Promise<DeleteEntriesResult> {
  if (Platform.OS !== "android") return { deleted: [], failed: paths.map((path) => ({ path, error: "failed" })) };
  try { return await nativeModule().deleteEntries(paths); }
  catch { return { deleted: [], failed: paths.map((path) => ({ path, error: "failed" })) }; }
}

export async function checkConflicts(sourcePaths: string[], destinationDir: string): Promise<string[]> {
  if (Platform.OS !== "android") return [];
  try { return await nativeModule().checkConflicts(sourcePaths, destinationDir); } catch { return []; }
}

export async function transferEntries(
  operationId: string,
  sourcePaths: string[],
  destinationDir: string,
  mode: TransferMode,
  conflictPolicy: TransferConflictPolicy,
): Promise<TransferResult> {
  if (Platform.OS !== "android") {
    return { success: false, cancelled: false, error: "unsupported_platform", done: [], skipped: [], failed: [] };
  }
  try {
    return await nativeModule().transferEntries(operationId, sourcePaths, destinationDir, mode, conflictPolicy);
  } catch (error) {
    return {
      success: false,
      cancelled: false,
      error: error instanceof Error ? error.message : "transfer_failed",
      done: [],
      skipped: [],
      failed: [],
    };
  }
}

export function cancelTransfer(operationId: string): boolean {
  if (Platform.OS !== "android") return false;
  try { return nativeModule().cancelTransfer(operationId); } catch { return false; }
}

export function addTransferProgressListener(callback: (event: TransferProgressEvent) => void): () => void {
  if (Platform.OS !== "android") return () => {};
  const subscription = nativeModule().addListener("onTransferProgress", callback);
  return () => subscription.remove();
}

export function addPipActionListener(callback: (event: PipActionEvent) => void): () => void {
  if (Platform.OS !== "android" || Number(Platform.Version) < 26) return () => {};
  try {
    const subscription = nativeModule().addListener("onPipAction", callback);
    return () => {
      try { subscription.remove(); } catch { /* The native module may already be destroyed. */ }
    };
  } catch {
    return () => {};
  }
}

export function volumeLabel(volume: StorageVolume, indexAmongRemovable: number): string {
  if (volume.isPrimary) return "Phone Storage";
  const index = Math.max(0, Math.trunc(indexAmongRemovable));
  return index === 0 ? "External Storage" : `External Storage ${index + 1}`;
}

export async function readAllFilesDirectory(path: string, extensions: string[]): Promise<AllFilesEntry[]> {
  return nativeModule().listDirectory(path, extensions);
}

export async function readVideoMetadata(path: string, size: number, modifiedTime: number): Promise<NativeVideoMetadata> {
  if (Platform.OS !== "android") throw new Error("Native video metadata is available in the Android app.");
  return nativeModule().getMediaMetadata(path, size, modifiedTime);
}

export async function captureVideoFrame(source: string, positionMs: number, baseName: string): Promise<ScreenshotCaptureResult> {
  if (Platform.OS !== "android") return { success: false, error: "Screenshot capture is only available on Android." };
  try {
    return await nativeModule().captureVideoFrame(source, positionMs, baseName);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Native screenshot capture failed." };
  }
}

export async function openAllFilesAccessSettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  await nativeModule().openSettings();
}
