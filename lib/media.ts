import * as MediaLibrary from "expo-media-library/legacy";
import * as FileSystem from "expo-file-system/legacy";
import { PermissionsAndroid, Platform } from "react-native";

export type LibraryMode = "all" | "files" | "folders";
export type LibraryLayout = "list" | "grid";
export type SortKey =
  | "title"
  | "date"
  | "played"
  | "status"
  | "length"
  | "size"
  | "resolution"
  | "path"
  | "frameRate"
  | "type";
export type MediaField =
  | "thumbnail"
  | "length"
  | "extension"
  | "playTime"
  | "resolution"
  | "frameRate"
  | "path"
  | "size"
  | "date";

export type PlayerVideo = MediaLibrary.Asset & {
  fileSize?: number;
  folderPath?: string;
  frameRate?: number | null;
  thumbnailUri?: string | null;
};
export type VideoFolder = {
  id: string;
  title: string;
  videos: PlayerVideo[];
  path?: string;
  storageLabel?: string;
};

export const STANDARD_EXTENSIONS = [
  "mp4", "mkv", "avi", "mov", "wmv", "flv", "webm", "m4v", "3gp", "3g2",
  "mpg", "mpeg", "ts", "m2ts", "mts", "ogv", "vob", "divx", "f4v", "asf", "rm", "rmvb",
];

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/** Convert a SAF document id (volumeId:relative/path) to Android's canonical path. */
export function safUriToRealPath(uri: string): string | undefined {
  const encoded = uri.match(/\/(?:tree|document)\/([^/?#]+)/)?.[1];
  if (!encoded) return undefined;
  let id = encoded;
  try { id = decodeURIComponent(encoded); } catch { /* Keep provider encoding when malformed. */ }
  const colon = id.indexOf(":");
  if (colon < 0) return undefined;
  const volume = id.slice(0, colon);
  const relative = id.slice(colon + 1).replace(/^\/+|\/+$/g, "");
  const root = volume.toLowerCase() === "primary" ? "/storage/emulated/0" : `/storage/${volume}`;
  return relative ? `${root}/${relative}` : root;
}

export function realVideoPath(video: PlayerVideo): string | undefined {
  if (video.folderPath) return `${video.folderPath.replace(/\/$/, "")}/${video.filename}`.replace(/\\/g, "/");
  if (video.uri.startsWith("file://")) {
    try { return decodeURIComponent(video.uri.slice(7).split("?")[0]); } catch { return video.uri.slice(7).split("?")[0]; }
  }
  return safUriToRealPath(video.uri);
}

export function folderForVideo(asset: PlayerVideo, folders: VideoFolder[]): string {
  return asset.albumId ?? folders[0]?.id ?? "device";
}

export async function scanDeviceVideos(options: {
  extensions: string[];
  includeHidden: boolean;
  requestPermission?: boolean;
}): Promise<{ videos: PlayerVideo[]; folders: VideoFolder[] }> {
  if (Platform.OS === "web") {
    throw new Error("Device storage scanning is available in the Android app, not Web Preview.");
  }

  let permission = await MediaLibrary.getPermissionsAsync(false, ["video"]);
  if (!permission.granted && options.requestPermission !== false) {
    if (Platform.OS === "android" && Number(Platform.Version) >= 34) {
      await PermissionsAndroid.requestMultiple([
        "android.permission.READ_MEDIA_VIDEO",
        "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
      ]);
      permission = await MediaLibrary.getPermissionsAsync(false, ["video"]);
    } else {
      permission = await MediaLibrary.requestPermissionsAsync(false, ["video"]);
    }
  }
  if (!permission.granted) {
    throw new Error("Allow video access to scan clips stored on this device.");
  }

  const allowed = new Set(options.extensions.map((value) => value.replace(/^\./, "").toLowerCase()));
  const allVideos: PlayerVideo[] = [];
  let after: string | undefined;
  let more = true;
  while (more) {
    const page = await MediaLibrary.getAssetsAsync({
      first: 500,
      after,
      mediaType: "video",
      sortBy: [["creationTime", false]],
    });
    allVideos.push(...page.assets);
    after = page.endCursor;
    more = page.hasNextPage;
  }

  const videos = allVideos.filter((asset) => {
    const ext = extensionOf(asset.filename);
    const hidden = asset.filename.startsWith(".");
    return allowed.has(ext) && (options.includeHidden || !hidden);
  });

  for (let offset = 0; offset < videos.length; offset += 32) {
    await Promise.all(videos.slice(offset, offset + 32).map(async (video) => {
      if (video.fileSize != null) return;
      try {
        const info = await FileSystem.getInfoAsync(video.uri);
        if (info.exists && !info.isDirectory && typeof info.size === "number") video.fileSize = info.size;
      } catch { /* Size can be unavailable for provider-backed or restricted media. */ }
    }));
  }

  const albumList = await MediaLibrary.getAlbumsAsync({ includeSmartAlbums: false });
  const albumsById = new Map(albumList.map((album) => [album.id, album.title]));
  for (const video of videos) {
    if (video.uri.startsWith("file://")) {
      try {
        const decoded = decodeURIComponent(video.uri.slice("file://".length).split("?")[0]);
        video.folderPath = decoded.slice(0, decoded.lastIndexOf("/")) || undefined;
      } catch { /* Keep the path unavailable when the provider URI cannot be decoded. */ }
    }
  }

  const grouped = new Map<string, PlayerVideo[]>();
  for (const video of videos) {
    const folderId = video.folderPath ?? video.albumId ?? "device";
    video.albumId = folderId;
    const existing = grouped.get(folderId) ?? [];
    existing.push(video);
    grouped.set(folderId, existing);
  }

  const folders: VideoFolder[] = Array.from(grouped.entries())
    .map(([id, folderVideos]) => {
      const rawTitle = id === "device" ? "Internal storage" : id.startsWith("/") ? id.split("/").pop() ?? "Videos" : albumsById.get(id) ?? "Videos";
      const title = rawTitle === "0" ? "Internal storage" : rawTitle;
      const path = folderVideos.find((video) => video.folderPath)?.folderPath;
      return { id, title, videos: folderVideos, path };
    })
    .filter((folder) => options.includeHidden || !folder.title.startsWith("."))
    .sort((a, b) => a.title.localeCompare(b.title));

  return { videos, folders };
}

/** SAF folder scan with incremental diagnostics. Android providers can reject listing a
 * child document URI even when it is a file; matching video extensions then identify files.
 */
export type FolderScanDebug = {
  pickerResult: string; rootUri?: string; stage: string; firstError?: string;
  folder: string; entriesSeen: number; foldersEntered: number; filesMatched: number; dropped: Record<string, number>;
};
export async function chooseAndScanFolder(options: {
  extensions: string[]; includeHidden: boolean; recognizeNomedia: boolean;
  directoryUri?: string;
  onDiagnostics?: (items: FolderScanDebug[]) => void;
}): Promise<{ videos: PlayerVideo[]; folders: VideoFolder[]; debug: FolderScanDebug[]; error?: string }> {
  if (Platform.OS !== "android") throw new Error("Choose-folder scanning is available in the Android app.");
  const access = FileSystem.StorageAccessFramework;
  const debug: FolderScanDebug[] = [{ pickerResult: "pending", stage: "picker result", folder: "(not selected)", entriesSeen: 0, foldersEntered: 0, filesMatched: 0, dropped: {} }];
  const publish = () => options.onDiagnostics?.(debug.map((item) => ({ ...item, dropped: { ...item.dropped } })));
  const fail = (stage: string, error: unknown, uri?: string) => {
    const message = error instanceof Error ? error.message : String(error);
    if (!debug[0].firstError) debug[0].firstError = message;
    debug[0].stage = stage; if (uri) debug[0].rootUri = uri; publish();
    return { videos: [] as PlayerVideo[], folders: [] as VideoFolder[], debug: [...debug], error: message };
  };
  publish();
  let rootUri = options.directoryUri;
  if (rootUri) {
    debug[0].pickerResult = "saved grant";
  } else {
    let permission: Awaited<ReturnType<typeof access.requestDirectoryPermissionsAsync>>;
    try { permission = await access.requestDirectoryPermissionsAsync(); }
    catch (error) { return fail("picker result", error); }
    if (!permission.granted || !permission.directoryUri) {
      debug[0].pickerResult = "cancelled or not granted"; debug[0].stage = "picker result"; publish();
      return { videos: [], folders: [], debug: [...debug], error: "Folder picker was cancelled or access was not granted." };
    }
    rootUri = permission.directoryUri;
    debug[0].pickerResult = "granted";
  }
  debug[0].rootUri = rootUri; debug[0].stage = "root listing"; publish();
  const lastPart = (uri: string) => {
    const document = uri.match(/\/document\/([^/?#]+)/)?.[1];
    const raw = document ?? uri.split("/").filter(Boolean).pop() ?? "";
    let decoded = raw; try { decoded = decodeURIComponent(raw); } catch { /* retain provider encoding */ }
    return decoded.split(":").pop()?.split("/").pop() ?? decoded;
  };
  const rootName = lastPart(rootUri) || "Selected folder";
  const rootPath = safUriToRealPath(rootUri) ?? rootName;
  const allowed = new Set(options.extensions.map((value) => value.replace(/^\./, "").trim().toLowerCase()).filter(Boolean));
  const byFolder = new Map<string, PlayerVideo[]>(); const folderTitles = new Map<string, string>();
  let visited = 0;
  const walk = async (directoryUri: string, relative: string, depth: number): Promise<void> => {
    const label = relative || rootName;
    const stats: FolderScanDebug = { pickerResult: "granted", rootUri, stage: relative ? "entering a subfolder" : "root listing", folder: label, entriesSeen: 0, foldersEntered: 0, filesMatched: 0, dropped: {} };
    debug.push(stats); publish();
    if (depth > 14 || visited >= 5000) { stats.dropped[depth > 14 ? "depth limit" : "entry limit"] = 1; publish(); return; }
    let children: string[];
    try { children = await access.readDirectoryAsync(directoryUri); stats.entriesSeen = children.length; }
    catch (error) { const msg = error instanceof Error ? error.message : String(error); stats.dropped[`listing error: ${msg}`] = 1; if (!debug[0].firstError) debug[0].firstError = msg; debug[0].stage = depth ? "entering a subfolder" : "root listing"; publish(); if (!depth) throw error; return; }
    if (options.recognizeNomedia) {
      for (const uri of children) if (lastPart(uri).toLowerCase() === ".nomedia") { stats.dropped[".nomedia folder skipped"] = children.length; publish(); return; }
    }
    for (const uri of children) {
      if (visited >= 5000) { stats.dropped["entry limit"] = (stats.dropped["entry limit"] ?? 0) + 1; break; }
      visited++; const name = lastPart(uri); const ext = extensionOf(name); const isVideoName = allowed.has(ext);
      try {
        let nested: string[] | null = null;
        try { nested = await access.readDirectoryAsync(uri); } catch { /* Document child may not be a tree URI. */ }
        let info: FileSystem.FileInfo | null = null;
        if (!nested && !isVideoName) {
          try { info = await FileSystem.getInfoAsync(uri); } catch (error) { const reason = `getInfoAsync error: ${error instanceof Error ? error.message : String(error)}`; stats.dropped[reason] = (stats.dropped[reason] ?? 0) + 1; }
        }
        const isDirectory = nested !== null || (!isVideoName && info?.exists === true && info.isDirectory);
        if (isDirectory) {
          if (name === ".MyVideoPlayer-Recycle") { stats.dropped["recycle bin folder skipped"] = (stats.dropped["recycle bin folder skipped"] ?? 0) + 1; publish(); continue; }
          if (!options.includeHidden && name.startsWith(".")) { stats.dropped["hidden folder"] = (stats.dropped["hidden folder"] ?? 0) + 1; continue; }
          stats.foldersEntered++; publish(); await walk(uri, relative ? `${relative}/${name}` : name, depth + 1); continue;
        }
        if (!isVideoName) { stats.dropped[`extension not allowed (.${ext || "none"})`] = (stats.dropped[`extension not allowed (.${ext || "none"})`] ?? 0) + 1; publish(); continue; }
        if (!options.includeHidden && name.startsWith(".")) { stats.dropped["hidden file"] = (stats.dropped["hidden file"] ?? 0) + 1; publish(); continue; }
        debug[0].stage = "reading a file";
        if (!info) { try { info = await FileSystem.getInfoAsync(uri); } catch (error) { const reason = `getInfoAsync error: ${error instanceof Error ? error.message : String(error)}`; stats.dropped[reason] = (stats.dropped[reason] ?? 0) + 1; if (!debug[0].firstError) debug[0].firstError = reason; } }
        const folderLabel = relative || rootName; const usable = info?.exists ? info : null; const mtime = usable?.modificationTime || Date.now() / 1000;
        const folderPath = relative ? `${rootPath}/${relative}` : rootPath;
        const folderId = folderPath;
        const asset: PlayerVideo = { id: uri, filename: name, uri, mediaType: "video", width: 0, height: 0, creationTime: mtime * 1000, modificationTime: mtime * 1000, duration: 0, albumId: folderId, fileSize: usable?.size, folderPath };
        const group = byFolder.get(folderId) ?? []; group.push(asset); byFolder.set(folderId, group); folderTitles.set(folderId, folderLabel.split("/").pop() || rootName); stats.filesMatched++; publish();
      } catch (error) { const reason = `entry error: ${error instanceof Error ? error.message : String(error)}`; stats.dropped[reason] = (stats.dropped[reason] ?? 0) + 1; if (!debug[0].firstError) debug[0].firstError = reason; publish(); }
    }
  };
  try { await walk(rootUri, "", 0); }
  catch (error) { const result = fail("root listing", error, rootUri); return { ...result, debug: [...debug] }; }
  debug[0].stage = "complete"; publish();
  const folders = Array.from(byFolder.entries()).map(([id, videos]) => ({ id, title: folderTitles.get(id) ?? rootName, videos })).sort((a, b) => a.title.localeCompare(b.title));
  return { videos: folders.flatMap((folder) => folder.videos), folders, debug: [...debug] };
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

export function sortVideos(
  videos: PlayerVideo[],
  sort: SortKey,
  ascending: boolean,
  playedAt: Record<string, number>,
): PlayerVideo[] {
  const copy = [...videos];
  copy.sort((a, b) => {
    const missing = (video: PlayerVideo) => sort === "length" ? video.duration <= 0 : sort === "resolution" ? video.width <= 0 || video.height <= 0 : sort === "frameRate" ? !video.frameRate : false;
    const aMissing = missing(a), bMissing = missing(b);
    if (aMissing !== bMissing) return aMissing ? 1 : -1;
    let result = 0;
    switch (sort) {
      case "title":
        result = a.filename.localeCompare(b.filename, undefined, { sensitivity: "base" });
        break;
      case "date":
        result = a.creationTime - b.creationTime;
        break;
      case "played":
        result = (playedAt[a.id] ?? 0) - (playedAt[b.id] ?? 0);
        break;
      case "status":
        result = Number(Boolean(playedAt[a.id])) - Number(Boolean(playedAt[b.id]));
        break;
      case "length":
        result = a.duration - b.duration;
        break;
      case "size":
        result = (a.fileSize ?? -1) - (b.fileSize ?? -1);
        break;
      case "resolution":
        result = a.width * a.height - b.width * b.height;
        break;
      case "path":
        result = a.uri.localeCompare(b.uri);
        break;
      case "frameRate":
        result = (a.frameRate ?? 0) - (b.frameRate ?? 0);
        break;
      case "type":
        result = extensionOf(a.filename).localeCompare(extensionOf(b.filename), undefined, { sensitivity: "base" });
        break;
    }
    return ascending ? result : -result;
  });
  return copy;
}
