import * as FileSystem from "expo-file-system/legacy";
import { readVideoMetadata, type NativeVideoMetadata } from "@/modules/all-files-access";

export type VideoMetadata = Omit<NativeVideoMetadata, "cacheKey">;

const CACHE_FILE = "my-video-player-video-metadata-v2.json";
const MAX_CONCURRENT_READS = 2;
const values = new Map<string, VideoMetadata>();
const pending = new Map<string, Promise<VideoMetadata>>();
const queue: Array<() => void> = [];
let activeReads = 0;
let cacheLoaded: Promise<void> | null = null;
let writes = Promise.resolve();

export function videoMetadataKey(path: string, size?: number, modifiedTime?: number): string {
  return `${path}|${Math.trunc(size ?? 0)}|${Math.trunc(modifiedTime ?? 0)}`;
}

function cacheUri(): string | null {
  return FileSystem.documentDirectory ? `${FileSystem.documentDirectory}${CACHE_FILE}` : null;
}

async function ensureCacheLoaded(): Promise<void> {
  if (!cacheLoaded) {
    cacheLoaded = (async () => {
      const uri = cacheUri();
      if (!uri) return;
      try {
        const info = await FileSystem.getInfoAsync(uri);
        if (!info.exists) return;
        const parsed = JSON.parse(await FileSystem.readAsStringAsync(uri)) as Record<string, VideoMetadata>;
        for (const [key, value] of Object.entries(parsed)) {
          if (value && typeof value.duration === "number" && typeof value.width === "number" && typeof value.height === "number") values.set(key, value);
        }
      } catch {
        // A corrupt or unavailable metadata cache is rebuilt from the source files on demand.
      }
    })();
  }
  await cacheLoaded;
}

function persistCache(): void {
  const uri = cacheUri();
  if (!uri) return;
  const snapshot = JSON.stringify(Object.fromEntries(values));
  writes = writes.then(() => FileSystem.writeAsStringAsync(uri, snapshot, { encoding: FileSystem.EncodingType.UTF8 })).catch(() => {});
}

function schedule<T>(work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push(() => {
      activeReads++;
      void work().then(resolve, reject).finally(() => {
        activeReads--;
        const next = queue.shift();
        if (next) next();
      });
    });
    if (activeReads < MAX_CONCURRENT_READS) queue.shift()?.();
  });
}

export async function getVideoMetadata(path: string, size = 0, modifiedTime = 0): Promise<VideoMetadata> {
  await ensureCacheLoaded();
  const key = videoMetadataKey(path, size, modifiedTime);
  const cached = values.get(key);
  if (cached) return cached;
  const existing = pending.get(key);
  if (existing) return existing;

  const task = schedule(async () => {
    const result = await readVideoMetadata(path, size, modifiedTime);
    const metadata: VideoMetadata = {
      duration: result.duration,
      width: result.width,
      height: result.height,
      frameRate: result.frameRate,
      thumbnailUri: result.thumbnailUri,
    };
    values.set(key, metadata);
    persistCache();
    return metadata;
  });
  pending.set(key, task);
  try {
    return await task;
  } finally {
    pending.delete(key);
  }
}

export async function refreshVideoMetadataAfterThumbnailError(path: string, size = 0, modifiedTime = 0, failedThumbnailUri?: string): Promise<VideoMetadata> {
  await ensureCacheLoaded();
  const key = videoMetadataKey(path, size, modifiedTime);
  const inFlight = pending.get(key);
  if (inFlight) await inFlight.catch(() => undefined);

  const cached = values.get(key);
  values.delete(key);
  const thumbnailUris = new Set([cached?.thumbnailUri, failedThumbnailUri].filter((uri): uri is string => Boolean(uri && /^file:\/\/.*\/cache\/video-[a-f0-9]{64}\.jpg$/i.test(uri))));
  await Promise.all(Array.from(thumbnailUris, (uri) => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})));
  persistCache();
  return getVideoMetadata(path, size, modifiedTime);
}
