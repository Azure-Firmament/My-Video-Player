import { requireNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

type AllFilesAccessNative = {
  isGranted(): boolean;
  configureLegacyPictureInPicture(enabled: boolean, width: number, height: number): void;
  openSettings(): Promise<void>;
  getStorageRoots(): string[];
  listDirectory(path: string, extensions: string[]): Promise<AllFilesEntry[]>;
  getMediaMetadata(path: string, size: number, modifiedTime: number): Promise<NativeVideoMetadata>;
  captureVideoFrame(source: string, positionMs: number, baseName: string): Promise<ScreenshotCaptureResult>;
};

export type AllFilesEntry = { name: string; path: string; isDirectory: boolean; size: number; modificationTime: number };
export type NativeVideoMetadata = { duration: number; width: number; height: number; frameRate: number | null; thumbnailUri: string | null; cacheKey: string };
export type ScreenshotCaptureResult = { success: true; uri: string; fileName: string } | { success: false; error: string };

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

export async function getAllFilesStorageRoots(): Promise<string[]> {
  if (Platform.OS !== "android") return [];
  try { return nativeModule().getStorageRoots(); } catch { return []; }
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
