import * as FileSystem from "expo-file-system/legacy";
import type { PlayerVideo, VideoFolder } from "@/lib/media";

export type CachedLibrary = {
  videos: PlayerVideo[];
  folders: VideoFolder[];
  grantedFolders: GrantedFolder[];
  allFilesDirectoryMtimes?: Record<string, number>;
  scannedExtensions?: string[];
  hiddenItemsIncluded?: boolean;
  scannedAt: number;
};

export type GrantedFolder = { uri: string; name: string; videos: PlayerVideo[]; folders: VideoFolder[] };

const CACHE_FILE = "my-video-player-library-v1.json";
let pendingCacheWrite: Promise<void> = Promise.resolve();

function cacheUri(): string | null {
  return FileSystem.documentDirectory ? `${FileSystem.documentDirectory}${CACHE_FILE}` : null;
}

export async function loadCachedLibrary(): Promise<CachedLibrary | null> {
  const uri = cacheUri();
  if (!uri) return null;

  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) return null;
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(uri)) as Partial<CachedLibrary>;
    if (!Array.isArray(parsed.videos) || !Array.isArray(parsed.folders)) return null;
    return {
      videos: parsed.videos as PlayerVideo[],
      folders: parsed.folders as VideoFolder[],
      grantedFolders: Array.isArray(parsed.grantedFolders) ? parsed.grantedFolders as GrantedFolder[] : [],
      allFilesDirectoryMtimes: parsed.allFilesDirectoryMtimes && typeof parsed.allFilesDirectoryMtimes === "object" ? parsed.allFilesDirectoryMtimes as Record<string, number> : {},
      scannedExtensions: Array.isArray(parsed.scannedExtensions) ? parsed.scannedExtensions.map((item) => String(item).toLowerCase()) : [],
      hiddenItemsIncluded: parsed.hiddenItemsIncluded === true,
      scannedAt: typeof parsed.scannedAt === "number" ? parsed.scannedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function saveCachedLibrary(videos: PlayerVideo[], folders: VideoFolder[], grantedFolders: GrantedFolder[] = [], allFilesDirectoryMtimes: Record<string, number> = {}, scannedExtensions: string[] = [], hiddenItemsIncluded = false): Promise<void> {
  const uri = cacheUri();
  if (!uri) return;

  const snapshot: CachedLibrary = { videos, folders, grantedFolders, allFilesDirectoryMtimes, scannedExtensions, hiddenItemsIncluded, scannedAt: Date.now() };
  const serialized = JSON.stringify(snapshot);
  pendingCacheWrite = pendingCacheWrite.catch(() => {}).then(() => FileSystem.writeAsStringAsync(uri, serialized, {
    encoding: FileSystem.EncodingType.UTF8,
  }));
  return pendingCacheWrite;
}
