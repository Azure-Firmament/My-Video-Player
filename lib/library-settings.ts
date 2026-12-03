import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  STANDARD_EXTENSIONS,
  type LibraryLayout,
  type LibraryMode,
  type MediaField,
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
  extensions: string[];
};

export type MarkState = "lastPlayed" | "finished" | "new";

export type LocalLibraryData = {
  settings: LibrarySettings;
  playedAt: Record<string, number>;
  lastPlayedByFolder: Record<string, string>;
  progress: Record<string, number>;
  marks: Record<string, MarkState>;
};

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
  extensions: [...STANDARD_EXTENSIONS],
};

const KEY = "darkplay.local-library.v1";
let pendingWrite: Promise<void> = Promise.resolve();

export function defaultLocalData(): LocalLibraryData {
  return { settings: DEFAULT_SETTINGS, playedAt: {}, lastPlayedByFolder: {}, progress: {}, marks: {} };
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
