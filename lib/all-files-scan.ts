import type { PlayerVideo, VideoFolder } from "@/lib/media";
import { extensionOf } from "@/lib/media";
import { readAllFilesDirectory, type AllFilesEntry } from "@/modules/all-files-access";

export type AllFilesScanProgress = { foldersScanned: number; currentPath: string };
export type AllFilesScanResult = {
  videos: PlayerVideo[];
  folders: VideoFolder[];
  directoryMtimes: Record<string, number>;
  foldersScanned: number;
  errors: string[];
};

type DirectoryEntry = AllFilesEntry & { changed: boolean };

function fileUri(path: string): string {
  const encodedPath = path.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `file://${encodedPath}`;
}

export async function scanAllFilesStorage(options: {
  roots: string[];
  extensions: string[];
  includeHidden: boolean;
  previousDirectoryMtimes?: Record<string, number>;
  onProgress?: (progress: AllFilesScanProgress) => void;
}): Promise<AllFilesScanResult> {
  const allowed = new Set(options.extensions.map((item) => item.trim().replace(/^\./, "").toLowerCase()).filter(Boolean));
  const previous = options.previousDirectoryMtimes ?? {};
  const directoryMtimes: Record<string, number> = {};
  const videosByPath = new Map<string, PlayerVideo>();
  const videosByFolder = new Map<string, PlayerVideo[]>();
  const visitedDirectories = new Set<string>();
  const errors: string[] = [];
  let foldersScanned = 0;
  let entriesVisited = 0;
  const maxEntries = 250_000;
  const maxDepth = 64;

  const walk = async (directory: string, depth: number): Promise<void> => {
    if (depth > maxDepth || entriesVisited >= maxEntries) return;
    const normalizedDirectory = directory.replace(/\/$/, "");
    if (/\/android\/(data|obb)(\/|$)/i.test(normalizedDirectory) || visitedDirectories.has(normalizedDirectory)) return;
    visitedDirectories.add(normalizedDirectory);
    foldersScanned++;
    options.onProgress?.({ foldersScanned, currentPath: normalizedDirectory });

    let entries: AllFilesEntry[];
    try {
      entries = await readAllFilesDirectory(normalizedDirectory, options.extensions);
    } catch (error) {
      if (errors.length < 50) errors.push(`${normalizedDirectory}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    const subdirectories: DirectoryEntry[] = [];
    for (const entry of entries) {
      entriesVisited++;
      if (entriesVisited >= maxEntries) break;
      if (entry.isDirectory && entry.name === ".MyVideoPlayer-Recycle") continue;
      if (!options.includeHidden && entry.name.startsWith(".")) continue;
      const canonicalPath = entry.path.replace(/\/$/, "");
      if (entry.isDirectory) {
        if (/\/android\/(data|obb)(\/|$)/i.test(canonicalPath)) continue;
        directoryMtimes[canonicalPath] = entry.modificationTime;
        subdirectories.push({ ...entry, changed: previous[canonicalPath] !== entry.modificationTime });
        continue;
      }
      if (!allowed.has(extensionOf(entry.name))) continue;
      const parentPath = canonicalPath.slice(0, canonicalPath.lastIndexOf("/")) || "/";
      const asset: PlayerVideo = {
        id: canonicalPath,
        filename: entry.name,
        uri: fileUri(canonicalPath),
        mediaType: "video",
        width: 0,
        height: 0,
        duration: 0,
        creationTime: entry.modificationTime * 1000,
        modificationTime: entry.modificationTime * 1000,
        albumId: parentPath,
        fileSize: entry.size,
        folderPath: parentPath,
      };
      videosByPath.set(canonicalPath, asset);
      const items = videosByFolder.get(parentPath) ?? [];
      items.push(asset);
      videosByFolder.set(parentPath, items);
    }

    subdirectories.sort((a, b) => Number(b.changed) - Number(a.changed) || b.modificationTime - a.modificationTime);
    for (const child of subdirectories) {
      await walk(child.path, depth + 1);
    }
  };

  const roots = Array.from(new Set(options.roots.map((root) => root.replace(/\/$/, ""))));
  for (const root of roots) await walk(root, 0);

  const folders: VideoFolder[] = Array.from(videosByFolder.entries()).map(([path, videos]) => ({
    id: path,
    title: path.split("/").pop() || "Storage",
    path,
    storageLabel: path === "/storage/emulated/0" ? "Internal storage" : undefined,
    videos,
  }));
  return { videos: Array.from(videosByPath.values()), folders, directoryMtimes, foldersScanned, errors };
}
