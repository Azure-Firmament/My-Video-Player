import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  STANDARD_EXTENSIONS,
  type LibraryLayout,
  type LibraryMode,
  type MediaField,
  type PlayerVideo,
  type SortKey,
} from "@/lib/media";

export type LibrarySettings = {
  mode: LibraryMode;
  layout: LibraryLayout;
  sort: SortKey;
  ascending: boolean;
  fields: Record<MediaField, boolean>;
  displayLengthOnThumbnail: boolean;
  showHidden: boolean;
  recognizeNomedia: boolean;
  recycleBin: boolean;
  extensions: string[];
};

export type MarkState = "lastPlayed" | "finished" | "new";

export type RecycleBinHistorySnapshot = {
  progress?: number;
  playedAt?: number;
  mark?: MarkState;
  automaticNew: boolean;
};

export type RecycleBinEntry = {
  id: string;
  binnedPath: string;
  originalPath: string;
  originalName: string;
  size: number;
  deletedAt: number;
  volumeRoot: string;
  history: RecycleBinHistorySnapshot;
};

export type LocalLibraryData = {
  settings: LibrarySettings;
  playedAt: Record<string, number>;
  lastPlayedByFolder: Record<string, string>;
  progress: Record<string, number>;
  marks: Record<string, MarkState>;
  autoNewIds: string[];
  recycleBin: RecycleBinEntry[];
};

export type PlayHistoryVideo = Pick<PlayerVideo, "id" | "duration">;
export type PlayHistory = Pick<LocalLibraryData, "playedAt" | "progress" | "marks">;

export function isNewVideo(video: Pick<PlayerVideo, "id">, history: Pick<LocalLibraryData, "playedAt" | "progress" | "marks">): boolean {
  const hasPlayRecord = (history.playedAt[video.id] ?? 0) > 0 || (history.progress[video.id] ?? 0) > 0;
  return history.marks[video.id] === "new" && !hasPlayRecord;
}

export function isPlayHistoryVideoFinished(video: PlayHistoryVideo, history: PlayHistory): boolean {
  if (history.marks[video.id] === "finished") return true;
  const duration = video.duration;
  const position = history.progress[video.id] ?? 0;
  return Number.isFinite(duration) && duration > 0
    && Number.isFinite(position) && position > 0
    && position >= duration - 5;
}

export function findLastPlayedUnfinishedVideoId(
  videos: ReadonlyMap<string, PlayHistoryVideo>,
  history: PlayHistory,
): string | undefined {
  let latestId: string | undefined;
  let latestTimestamp = Number.NEGATIVE_INFINITY;
  for (const [videoId, timestamp] of Object.entries(history.playedAt)) {
    const video = videos.get(videoId);
    if (!video || !Number.isFinite(timestamp) || timestamp <= 0 || isPlayHistoryVideoFinished(video, history)) continue;
    if (timestamp > latestTimestamp) {
      latestId = videoId;
      latestTimestamp = timestamp;
    }
  }
  return latestId;
}

export type VideoHistoryMove = { sourceId: string; destinationId: string; alternateSourceIds?: string[]; repointLastPlayedByFolder?: boolean };

export function moveVideoHistoryEntries(data: LocalLibraryData, moves: readonly VideoHistoryMove[]): LocalLibraryData {
  const progress = { ...data.progress };
  const playedAt = { ...data.playedAt };
  const marks = { ...data.marks };
  const autoNewIds = new Set(data.autoNewIds);
  let lastPlayedByFolder = { ...data.lastPlayedByFolder };

  for (const { sourceId, destinationId, alternateSourceIds = [], repointLastPlayedByFolder = false } of moves) {
    if (!sourceId || !destinationId || sourceId === destinationId) continue;

    const sourceIds = Array.from(new Set([sourceId, ...alternateSourceIds].filter((id) => id && id !== destinationId)));
    const firstSourceValue = <T,>(values: Record<string, T>): { found: boolean; value?: T } => {
      for (const id of sourceIds) {
        if (Object.prototype.hasOwnProperty.call(values, id)) return { found: true, value: values[id] };
      }
      return { found: false };
    };

    const sourceProgress = firstSourceValue(progress);
    const sourcePlayedAt = firstSourceValue(playedAt);
    const sourceMark = firstSourceValue(marks);
    const wasAutomaticallyNew = sourceIds.some((id) => autoNewIds.has(id));

    delete progress[destinationId];
    delete playedAt[destinationId];
    delete marks[destinationId];
    for (const id of sourceIds) {
      delete progress[id];
      delete playedAt[id];
      delete marks[id];
    }
    if (sourceProgress.found && sourceProgress.value !== undefined) progress[destinationId] = sourceProgress.value;
    if (sourcePlayedAt.found && sourcePlayedAt.value !== undefined) playedAt[destinationId] = sourcePlayedAt.value;
    if (sourceMark.found && sourceMark.value !== undefined) marks[destinationId] = sourceMark.value;

    autoNewIds.delete(destinationId);
    for (const id of sourceIds) autoNewIds.delete(id);
    if (wasAutomaticallyNew) autoNewIds.add(destinationId);

    lastPlayedByFolder = Object.fromEntries(Object.entries(lastPlayedByFolder).flatMap(([folderId, videoId]) => {
      if (videoId === destinationId) return [];
      if (!sourceIds.includes(videoId)) return [[folderId, videoId]];
      return repointLastPlayedByFolder ? [[folderId, destinationId]] : [];
    }));
  }

  return { ...data, progress, playedAt, marks, autoNewIds: Array.from(autoNewIds), lastPlayedByFolder };
}

export function removeVideoHistoryEntries(data: LocalLibraryData, videoIds: readonly string[]): LocalLibraryData {
  const removedIds = new Set(videoIds);
  if (removedIds.size === 0) return data;
  const progress = { ...data.progress };
  const playedAt = { ...data.playedAt };
  const marks = { ...data.marks };
  for (const videoId of removedIds) {
    delete progress[videoId];
    delete playedAt[videoId];
    delete marks[videoId];
  }
  return {
    ...data,
    progress,
    playedAt,
    marks,
    autoNewIds: data.autoNewIds.filter((videoId) => !removedIds.has(videoId)),
    lastPlayedByFolder: Object.fromEntries(Object.entries(data.lastPlayedByFolder).filter(([, videoId]) => !removedIds.has(videoId))),
  };
}

export const DEFAULT_SETTINGS: LibrarySettings = {
  mode: "all",
  layout: "list",
  sort: "title",
  ascending: true,
  fields: {
    thumbnail: true,
    length: true,
    extension: false,
    playTime: true,
    resolution: true,
    frameRate: false,
    path: true,
    size: true,
    date: false,
  },
  displayLengthOnThumbnail: true,
  showHidden: false,
  recognizeNomedia: true,
  recycleBin: false,
  extensions: [...STANDARD_EXTENSIONS],
};

const KEY = "darkplay.local-library.v1";
let pendingWrite: Promise<void> = Promise.resolve();

export function defaultLocalData(): LocalLibraryData {
  return { settings: DEFAULT_SETTINGS, playedAt: {}, lastPlayedByFolder: {}, progress: {}, marks: {}, autoNewIds: [], recycleBin: [] };
}

export function normalizeSettings(input: unknown): LibrarySettings {
  const raw = input && typeof input === "object" ? (input as Partial<LibrarySettings>) : {};
  const fields = raw.fields && typeof raw.fields === "object" ? raw.fields : {};
  const extensions = Array.isArray(raw.extensions)
    ? raw.extensions
        .map((item) => String(item).replace(/^\./, "").toLowerCase().trim())
        .filter((item) => /^[a-z0-9]{1,12}$/.test(item))
    : DEFAULT_SETTINGS.extensions;
  const modes: LibraryMode[] = ["all", "files", "folders"];
  const layouts: LibraryLayout[] = ["list", "grid"];
  const sorts: SortKey[] = [
    "title",
    "date",
    "played",
    "status",
    "length",
    "size",
    "resolution",
    "path",
    "frameRate",
    "type",
  ];
  return {
    mode: modes.includes(raw.mode as LibraryMode) ? (raw.mode as LibraryMode) : DEFAULT_SETTINGS.mode,
    layout: layouts.includes(raw.layout as LibraryLayout)
      ? (raw.layout as LibraryLayout)
      : DEFAULT_SETTINGS.layout,
    sort: sorts.includes(raw.sort as SortKey) ? (raw.sort as SortKey) : DEFAULT_SETTINGS.sort,
    ascending: typeof raw.ascending === "boolean" ? raw.ascending : true,
    fields: {
      ...DEFAULT_SETTINGS.fields,
      ...Object.fromEntries(
        Object.keys(DEFAULT_SETTINGS.fields).map((key) => [
          key,
          typeof (fields as Record<string, unknown>)[key] === "boolean"
            ? (fields as Record<string, boolean>)[key]
            : DEFAULT_SETTINGS.fields[key as MediaField],
        ]),
      ),
    } as Record<MediaField, boolean>,
    displayLengthOnThumbnail:
      typeof raw.displayLengthOnThumbnail === "boolean" ? raw.displayLengthOnThumbnail : true,
    showHidden: typeof raw.showHidden === "boolean" ? raw.showHidden : false,
    recognizeNomedia: typeof raw.recognizeNomedia === "boolean" ? raw.recognizeNomedia : true,
    recycleBin: typeof raw.recycleBin === "boolean" ? raw.recycleBin : false,
    extensions: Array.from(new Set(extensions.length ? extensions : [...DEFAULT_SETTINGS.extensions])),
  };
}

export async function loadLocalData(): Promise<LocalLibraryData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return defaultLocalData();
    const data = JSON.parse(raw) as Partial<LocalLibraryData>;
    return {
      settings: normalizeSettings(data.settings),
      playedAt: data.playedAt && typeof data.playedAt === "object" ? data.playedAt : {},
      lastPlayedByFolder:
        data.lastPlayedByFolder && typeof data.lastPlayedByFolder === "object"
          ? data.lastPlayedByFolder
          : {},
      progress: data.progress && typeof data.progress === "object" ? data.progress : {},
      marks: data.marks && typeof data.marks === "object" ? data.marks : {},
      autoNewIds: Array.isArray(data.autoNewIds) ? data.autoNewIds.filter((id): id is string => typeof id === "string") : [],
      recycleBin: Array.isArray(data.recycleBin) ? data.recycleBin : [],
    };
  } catch {
    return defaultLocalData();
  }
}

export function saveLocalData(data: LocalLibraryData): Promise<void> {
  const snapshot = JSON.stringify(data);
  pendingWrite = pendingWrite.catch(() => {}).then(() => AsyncStorage.setItem(KEY, snapshot));
  return pendingWrite;
}
