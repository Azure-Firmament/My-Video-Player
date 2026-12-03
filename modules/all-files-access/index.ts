import { requireNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

type AllFilesAccessNative = {
  isGranted(): boolean;
  openSettings(): Promise<void>;
  getStorageRoots(): string[];
  listDirectory(path: string, extensions: string[]): Promise<AllFilesEntry[]>;
  getMediaMetadata(path: string, size: number, modifiedTime: number): Promise<NativeVideoMetadata>;
};

export type AllFilesEntry = { name: string; path: string; isDirectory: boolean; size: number; modificationTime: number };
export type NativeVideoMetadata = { duration: number; width: number; height: number; frameRate: number | null; thumbnailUri: string | null; cacheKey: string };

function nativeModule(): AllFilesAccessNative {
  return requireNativeModule<AllFilesAccessNative>("AllFilesAccess");
}

export async function isAllFilesAccessGranted(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try { return nativeModule().isGranted(); } catch { return false; }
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

export async function openAllFilesAccessSettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  await nativeModule().openSettings();
}
