import AsyncStorage from "@react-native-async-storage/async-storage";

export type OnlineSource = { url: string; pageUrl?: string; headers?: Record<string, string>; contentType?: "hls" | "dash" | "progressive" };
export type OnlineEntry = Partial<OnlineSource> & { id: string; parentId: string | null; kind: "folder" | "video"; name: string; duration?: number; size?: number; thumbnail?: string };

const KEY = "online-library.v1";
export const newEntryId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function loadOnlineEntries(): Promise<OnlineEntry[]> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as OnlineEntry[]) : [];
}

export const saveOnlineEntries = (entries: OnlineEntry[]) => AsyncStorage.setItem(KEY, JSON.stringify(entries));
