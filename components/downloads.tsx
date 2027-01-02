import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Alert, Image, Modal, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ACCENT, tint } from "@/lib/theme";
import { readAllFilesDirectory } from "@/modules/all-files-access";
import { downloader, videoThumbnail } from "@/modules/web-video-browser";

export type VideoSource = { pageUrl?: string; headers?: Record<string, string>; contentType?: "hls" | "dash" | "progressive" };
export type Download = { id: string; name: string; path: string; url?: string; pageUrl?: string; headers?: Record<string, string>; stream?: boolean; status: "progress" | "paused" | "done" | "failed"; received: number; total: number; thumbnail?: string; error?: string };
const ROOT = downloader().storageRoot();
const KEY = "downloads.v1";
const FOLDER_KEY = "downloads.location";
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const megabytes = (size: number) => `${(size / 1048576).toFixed(1)} MB`;

export function useDownloads() {
  const [items, setItems] = useState<Download[]>([]);
  const [folder, setFolder] = useState(`${ROOT}/Download/Azure Player`);
  const loaded = useRef(false);
  useEffect(() => {
    Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(FOLDER_KEY)]).then(([raw, saved]) => {
      if (saved) setFolder(saved);
      const stored = raw ? (JSON.parse(raw) as Download[]) : [];
      setItems((current) => [...stored, ...current]);
      loaded.current = true;
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (loaded.current) void AsyncStorage.setItem(KEY, JSON.stringify(items));
  }, [items]);
  const active = items.some((item) => item.status === "progress");
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setItems((current) => current.map((item) => {
        if (item.status !== "progress") return item;
        const state = downloader().downloadState(item.id, item.path);
        return { ...item, status: state.status, error: state.error, received: state.received, total: state.total > 0 ? state.total : item.total };
      }));
    }, 700);
    return () => clearInterval(timer);
  }, [active]);

  // Thumbnails are made from the finished file itself. Each is tried once per session.
  const tried = useRef(new Set<string>());
  useEffect(() => {
    for (const item of items) {
      if (item.status !== "done" || item.thumbnail || tried.current.has(item.id)) continue;
      tried.current.add(item.id);
      videoThumbnail(item.path, {}).then((thumbnail) => { if (thumbnail) setItems((current) => current.map((other) => (other.id === item.id ? { ...other, thumbnail } : other))); }).catch(() => {});
    }
  }, [items]);

  const start = async (video: VideoSource & { name: string; url: string }) => {
    const { url, headers = {} } = video;
    if (!/^https?:/.test(url)) return;
    const stream = video.contentType === "hls" || video.contentType === "dash" || /\.(m3u8|mpd)([?#]|$)/i.test(url);
    let size = 0;
    let extension = /\.(mp4|webm|mkv|mov|m4v|avi|ts|3gp|flv)([?#]|$)/i.exec(url)?.[1]?.toLowerCase() ?? "mp4";
    try {
      if (stream) {
        const plan = await downloader().planStream(url, headers);
        if (plan.error) {
          Alert.alert("Download", plan.error);
          return;
        }
        size = plan.size;
        extension = plan.extension;
      } else {
        const response = await fetch(url, { method: "HEAD", headers });
        if (response.ok) size = Number(response.headers.get("content-length")) || 0;
      }
    } catch {
      if (stream) {
        Alert.alert("Download", "The stream could not be read.");
        return;
      }
    }
    Alert.alert("Download this video?", `${video.name}\nSize: ${size ? `${stream ? "about " : ""}${megabytes(size)}` : "unknown"}`, [
      { text: "Cancel", style: "cancel" },
      { text: "Confirm", onPress: async () => {
        // Android 13 and later ask before showing the progress notification; downloading works either way.
        if (Platform.OS === "android" && Number(Platform.Version) >= 33) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => {});
        const id = newId();
        const clean = video.name.replace(/\.(mp4|webm|mkv|mov|m4v)$/i, "").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 100) || "Video";
        const taken = (path: string) => items.some((item) => item.path === path);
        let path = `${folder}/${clean}.${extension}`;
        if (taken(path)) path = `${folder}/${clean} ${id.slice(-5)}.${extension}`;
        downloader().startDownload(id, url, headers, path, stream);
        setItems((current) => [...current, { id, name: clean, path, url, headers, pageUrl: video.pageUrl, stream, status: "progress", received: 0, total: size }]);
      } },
    ]);
  };
  // Also used to remove a finished entry from the history; the finished file is never touched.
  const cancel = (id: string) => {
    const target = items.find((item) => item.id === id);
    if (!target) return;
    if (target.status !== "done") downloader().cancelDownload(id, target.path);
    setItems((current) => current.filter((item) => item.id !== id));
  };
  const pause = (id: string) => downloader().pauseDownload(id);
  const resume = (item: Download) => {
    if (!item.url) return;
    downloader().startDownload(item.id, item.url, item.headers ?? {}, item.path, !!item.stream);
    setItems((current) => current.map((other) => (other.id === item.id ? { ...other, status: "progress", error: "" } : other)));
  };
  const chooseFolder = (path: string) => {
    setFolder(path);
    void AsyncStorage.setItem(FOLDER_KEY, path);
  };
  return { items, folder, chooseFolder, start, cancel, pause, resume };
}

function LocationPicker({ initial, onPick, onCancel }: { initial: string; onPick: (path: string) => void; onCancel: () => void }) {
  const [path, setPath] = useState(initial.startsWith(`${ROOT}/Download`) ? `${ROOT}/Download` : ROOT);
  const [folders, setFolders] = useState<{ name: string; path: string }[]>([]);
  useEffect(() => {
    let live = true;
    readAllFilesDirectory(path, []).then((entries) => { if (live) setFolders(entries.filter((entry) => entry.isDirectory)); }).catch(() => { if (live) setFolders([]); });
    return () => { live = false; };
  }, [path]);
  const up = () => (path === ROOT ? onCancel() : setPath(path.slice(0, path.lastIndexOf("/"))));
  return (
    <Modal animationType="slide" onRequestClose={up} statusBarTranslucent>
      <SafeAreaView style={styles.fill}>
        <View style={styles.header}>
          <Pressable onPress={up} style={styles.button}><Ionicons name="arrow-back" size={22} color="#EEEEEE" /></Pressable>
          <Text style={styles.title}>Download location</Text>
          <Pressable onPress={onCancel} style={styles.button}><Ionicons name="close" size={23} color="#EEEEEE" /></Pressable>
        </View>
        <Text style={styles.detail}>{path.replace(ROOT, "Phone Storage")}</Text>
        <ScrollView style={{ flex: 1 }}>
          {folders.length ? null : <Text style={[styles.detail, { textAlign: "center", margin: 40 }]}>No folders here, or storage access is not allowed.</Text>}
          {folders.map((entry) => <Pressable key={entry.path} onPress={() => setPath(entry.path)} style={styles.row}><Ionicons name="folder" size={36} color="#3D4550" /><Text style={styles.name}>{entry.name}</Text></Pressable>)}
        </ScrollView>
        <Pressable onPress={() => onPick(path)} style={styles.primary}><Text style={styles.primaryText}>USE THIS FOLDER</Text></Pressable>
      </SafeAreaView>
    </Modal>
  );
}

export function DownloadsScreen({ downloads, onClose, onPlay, onAddLink, onOpenPage }: { downloads: ReturnType<typeof useDownloads>; onClose: () => void; onPlay: (item: Download) => void; onAddLink: () => void; onOpenPage: (url: string) => void }) {
  const [menu, setMenu] = useState<Download | null>(null);
  const openPage = (item: Download) => {
    const address = item.pageUrl || item.url;
    if (address) onOpenPage(address);
    else Alert.alert("Open page", "The page was not recorded for this earlier download.");
  };
  const options: [ComponentProps<typeof Ionicons>["name"], string, (item: Download) => void][] = [
    ["globe-outline", "Open page", openPage],
    ["trash-outline", "Remove from history", (item) => downloads.cancel(item.id)],
  ];
  const [tab, setTab] = useState<"progress" | "done">("progress");
  const [settings, setSettings] = useState(false);
  const [picking, setPicking] = useState(false);
  const shown = downloads.items.filter((item) => (tab === "done" ? item.status === "done" : item.status !== "done"));
  return (
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <Pressable onPress={onClose} style={styles.button}><Ionicons name="arrow-back" size={22} color="#EEEEEE" /></Pressable>
          <Text style={styles.title}>Downloads</Text>
          <Pressable accessibilityLabel="Add link" onPress={onAddLink} style={styles.button}><Ionicons name="add" size={26} color="#EEEEEE" /></Pressable>
          <Pressable accessibilityLabel="Download settings" onPress={() => setSettings(true)} style={styles.button}><Ionicons name="settings-outline" size={22} color="#EEEEEE" /></Pressable>
        </View>
        <View style={styles.tabs}>
          {(["progress", "done"] as const).map((key) => <Pressable key={key} onPress={() => setTab(key)} style={[styles.tab, tab === key && { borderBottomColor: ACCENT }]}><Text style={[styles.name, tab === key && { color: ACCENT }]}>{key === "done" ? "Finished" : "Progress"}</Text></Pressable>)}
        </View>
        <ScrollView>
          {shown.map((item) => (
            <Pressable key={item.id} onPress={item.status === "done" ? () => onPlay(item) : undefined} style={styles.row}>
              <View style={styles.thumbnail}>{item.thumbnail ? <Image source={{ uri: item.thumbnail }} style={StyleSheet.absoluteFill} /> : <Ionicons name="film-outline" size={26} color="#777777" />}</View>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={2} style={styles.name}>{item.name}</Text>
                <Text style={styles.detail}>{item.status === "paused" ? `Paused · ${megabytes(item.received)}` : item.status === "failed" ? `Failed${item.error ? `: ${item.error}` : ""}` : item.status === "done" ? megabytes(item.received || item.total) : `${megabytes(item.received)}${item.total ? ` of ${megabytes(item.total)}` : ""}`}</Text>
                {item.status === "progress" && item.total ? <View style={styles.track}><View style={{ height: 3, width: `${Math.min(100, (item.received / item.total) * 100)}%`, backgroundColor: ACCENT }} /></View> : null}
              </View>
              {item.status === "progress" ? <Pressable accessibilityLabel="Pause download" onPress={() => downloads.pause(item.id)} style={styles.button}><Ionicons name="pause" size={20} color="#EEEEEE" /></Pressable> : null}
              {item.status === "paused" ? <Pressable accessibilityLabel="Resume download" onPress={() => downloads.resume(item)} style={styles.button}><Ionicons name="play" size={20} color="#EEEEEE" /></Pressable> : null}
              {item.status === "done" ? <Pressable accessibilityLabel="Options" onPress={() => setMenu(item)} style={styles.button}><Ionicons name="ellipsis-vertical" size={20} color="#EEEEEE" /></Pressable> : null}
              {item.status !== "done" ? <Pressable accessibilityLabel="Cancel download" onPress={() => downloads.cancel(item.id)} style={styles.button}><Ionicons name="close" size={20} color="#EEEEEE" /></Pressable> : null}
            </Pressable>
          ))}
          {shown.length ? null : <Text style={[styles.detail, { textAlign: "center", margin: 40 }]}>{tab === "done" ? "No finished downloads." : "Nothing is downloading."}</Text>}
        </ScrollView>
        {settings ? (
          <Modal animationType="slide" onRequestClose={() => setSettings(false)} statusBarTranslucent>
            <SafeAreaView style={styles.fill}>
              <View style={styles.header}>
                <Pressable onPress={() => setSettings(false)} style={styles.button}><Ionicons name="arrow-back" size={22} color="#EEEEEE" /></Pressable>
                <Text style={styles.title}>Download settings</Text>
              </View>
              <Pressable onPress={() => setPicking(true)} style={styles.row}><View><Text style={styles.name}>Download location</Text><Text style={styles.detail}>{downloads.folder.replace(ROOT, "Phone Storage")}</Text></View></Pressable>
              {picking ? <LocationPicker initial={downloads.folder} onCancel={() => setPicking(false)} onPick={(path) => { downloads.chooseFolder(path); setPicking(false); }} /> : null}
            </SafeAreaView>
          </Modal>
        ) : null}
        {menu ? (
          <Modal transparent animationType="fade" onRequestClose={() => setMenu(null)} statusBarTranslucent>
            <Pressable style={styles.shade} onPress={() => setMenu(null)}><View style={styles.card}>
              {options.map(([icon, label, run]) => <Pressable key={label} style={styles.option} onPress={() => { setMenu(null); run(menu); }}><Ionicons name={icon} size={20} color="#EEEEEE" /><Text style={styles.name}>{label}</Text></Pressable>)}
            </View></Pressable>
          </Modal>
        ) : null}
      </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: tint("#000000") },
  screen: { ...StyleSheet.absoluteFill, zIndex: 80, elevation: 80, backgroundColor: tint("#000000") },
  shade: { flex: 1, justifyContent: "center", padding: 28, backgroundColor: "#000000AA" },
  card: { borderRadius: 16, padding: 18, backgroundColor: tint("#1C1C1E") },
  option: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12 },
  header: { height: 62, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 4 },
  title: { flex: 1, color: "#FFFFFF", fontSize: 20 },
  button: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  tabs: { flexDirection: "row" },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: "transparent" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8 },
  thumbnail: { width: 112, height: 66, borderRadius: 8, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: tint("#1C1C1E") },
  name: { color: "#EEEEEE", fontSize: 14 },
  detail: { color: "#8D8D93", fontSize: 12, margin: 3 },
  track: { height: 3, backgroundColor: "#3A3A3C", marginTop: 4 },
  primary: { height: 48, margin: 12, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: ACCENT },
  primaryText: { color: "#FFFFFF", fontWeight: "700" },
});
