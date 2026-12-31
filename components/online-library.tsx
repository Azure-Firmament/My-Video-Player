import { Ionicons } from "@expo/vector-icons";
import { useImperativeHandle, useState, type ReactNode, type ComponentProps, type Ref } from "react";
import { Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { newEntryId, type OnlineEntry } from "@/lib/online-library";
import { ACCENT, ACCENT_SELECTED, tint } from "@/lib/theme";
import { FolderShape } from "@/components/DestinationBrowser";
import type { StyleProp, TextStyle, ViewStyle } from "react-native";

export type FolderStyles = { card: StyleProp<ViewStyle>; icon: StyleProp<ViewStyle>; info: StyleProp<ViewStyle>; title: StyleProp<TextStyle>; metaRow: StyleProp<ViewStyle>; countLabel: StyleProp<TextStyle>; sizeChip: StyleProp<TextStyle>; path: StyleProp<TextStyle>; font?: StyleProp<TextStyle> };

type IconName = ComponentProps<typeof Ionicons>["name"];
export type OnlineLibraryHandle = { handleBack: () => void };
type Change = (update: (entries: OnlineEntry[]) => OnlineEntry[]) => void;

const clock = (total: number) => {
  const seconds = Math.floor(total % 60).toString().padStart(2, "0");
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return hours ? `${hours}:${minutes.toString().padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
};
const megabytes = (size: number) => (size >= 1073741824 ? `${(size / 1073741824).toFixed(1)} GB` : `${Math.max(1, Math.round(size / 1048576))} MB`);

function Button({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.button}><Ionicons name={icon} size={22} color="#EEEEEE" /></Pressable>;
}

function Row({ entry, count, onPress, onMenu, onLongPress, selected, folderStyles, location = "Online Library", size = 0 }: { entry: OnlineEntry; count: number; onPress?: () => void; onMenu?: () => void; onLongPress?: () => void; selected?: boolean; folderStyles?: FolderStyles; location?: string; size?: number }): ReactNode {
  const folder = entry.kind === "folder";
  const highlight = selected ? { backgroundColor: ACCENT_SELECTED } : null;
  if (folder && folderStyles) {
    return (
      <Pressable onPress={onPress} onLongPress={onLongPress} style={[folderStyles.card, highlight]}>
        <View style={folderStyles.icon}><FolderShape /></View>
        <View style={folderStyles.info}>
          <Text numberOfLines={1} style={[folderStyles.title, folderStyles.font]}>{entry.name}</Text>
          <View style={folderStyles.metaRow}><Text style={[folderStyles.countLabel, folderStyles.font]}>{count === 1 ? "1 item" : `${count} items`}</Text><Text style={[folderStyles.sizeChip, folderStyles.font]}>{size ? megabytes(size) : "0 MB"}</Text></View>
          <Text numberOfLines={1} style={[folderStyles.path, folderStyles.font]}>{location}</Text>
        </View>
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} style={[styles.row, highlight]}>
      {folder ? <Ionicons name="folder" size={62} color="#3D4550" style={styles.folderIcon} /> : (
        <View style={styles.thumbnail}>
          {entry.thumbnail ? <Image source={{ uri: entry.thumbnail }} style={StyleSheet.absoluteFill} /> : <Ionicons name="film-outline" size={26} color="#777777" />}
          {entry.duration ? <Text style={styles.duration}>{clock(entry.duration)}</Text> : null}
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={styles.name}>{entry.name}</Text>
        {folder ? <Text style={styles.detail}>{count === 1 ? "1 item" : `${count} items`}</Text> : entry.size ? <Text style={styles.chip}>{megabytes(entry.size)}</Text> : null}
      </View>
      {onMenu ? <Button icon="ellipsis-vertical" label="Options" onPress={onMenu} /> : null}
    </Pressable>
  );
}

function NameDialog({ title, initial, onCancel, onDone }: { title: string; initial: string; onCancel: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState(initial);
  return (
    <Modal transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <View style={styles.shade}><View style={styles.card}>
        <Text style={styles.cardTitle}>{title}</Text>
        <TextInput autoFocus value={name} onChangeText={setName} style={styles.input} />
        <View style={styles.cardButtons}>
          <Pressable onPress={onCancel}><Text style={styles.action}>Cancel</Text></Pressable>
          <Pressable onPress={() => { if (name.trim()) onDone(name.trim()); }}><Text style={styles.action}>OK</Text></Pressable>
        </View>
      </View></View>
    </Modal>
  );
}

const childrenOf = (entries: OnlineEntry[], parentId: string | null) =>
  entries.filter((entry) => entry.parentId === parentId).sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1));

export function OnlinePicker({ title, actionLabel, entries, onChange, onPick, onCancel }: { title: string; actionLabel: string; entries: OnlineEntry[]; onChange: Change; onPick: (parentId: string | null) => void; onCancel: () => void }) {
  const [path, setPath] = useState<OnlineEntry[]>([]);
  const [creating, setCreating] = useState(false);
  const parentId = path.length ? path[path.length - 1].id : null;
  const up = () => (path.length ? setPath(path.slice(0, -1)) : onCancel());
  return (
    <Modal animationType="slide" onRequestClose={up} statusBarTranslucent>
      <SafeAreaView style={styles.fill}>
        <View style={styles.header}>
          <Button icon="arrow-back" label="Back" onPress={up} />
          <Text style={styles.title}>{title}</Text>
          <Button icon="close" label="Close" onPress={onCancel} />
        </View>
        <View style={styles.strip}><Ionicons name="link" size={18} color="#BBBBBB" /><Text style={styles.detail}>1 item selected</Text></View>
        <Text style={styles.crumbs}>{path.map((_, index) => (index ? path[index - 1].name : "Online Library")).map((name) => `${name}  ›  `).join("")}<Text style={{ color: ACCENT }}>{path.length ? path[path.length - 1].name : "Online Library"}</Text></Text>
        <ScrollView style={{ flex: 1 }}>
          {childrenOf(entries, parentId).map((entry) => <Row key={entry.id} entry={entry} count={childrenOf(entries, entry.id).length} onPress={entry.kind === "folder" ? () => setPath([...path, entry]) : undefined} />)}
        </ScrollView>
        <View style={styles.bottom}>
          <Pressable onPress={() => setCreating(true)} style={styles.create}><Ionicons name="folder-open-outline" size={22} color="#EEEEEE" /><Text style={styles.createText}>CREATE</Text></Pressable>
          <Pressable onPress={() => onPick(parentId)} style={styles.primary}><Text style={styles.primaryText}>{actionLabel}</Text></Pressable>
        </View>
        {creating ? <NameDialog title="New folder" initial="" onCancel={() => setCreating(false)} onDone={(name) => { onChange((all) => [...all, { id: newEntryId(), parentId, kind: "folder", name }]); setCreating(false); }} /> : null}
      </SafeAreaView>
    </Modal>
  );
}

export function OnlineLibraryScreen({ ref, entries, onChange, onClose, onAddLink, onSettings, onDownloads, onDownload, folderStyles, onPlay, onOpenPage }: { ref?: Ref<OnlineLibraryHandle>; entries: OnlineEntry[]; onChange: Change; onClose: () => void; onAddLink: () => void; onSettings: () => void; onDownloads: () => void; onDownload: (entry: OnlineEntry) => void; folderStyles: FolderStyles; onPlay: (entry: OnlineEntry) => void; onOpenPage: (url: string) => void }) {
  const [path, setPath] = useState<string[]>([]);
  const [menu, setMenu] = useState<OnlineEntry | null>(null);
  const [renaming, setRenaming] = useState<OnlineEntry | null>(null);
  const [transfer, setTransfer] = useState<{ entry: OnlineEntry; copy: boolean } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const toggle = (id: string) => setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const withContents = (id: string): string[] => [id, ...entries.filter((entry) => entry.parentId === id).flatMap((entry) => withContents(entry.id))];
  const remove = () => {
    setMore(false);
    Alert.alert("Delete from Online Library?", "Selected folders are deleted with everything inside them. Downloaded files are kept.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => { const gone = new Set(selected.flatMap(withContents)); onChange((all) => all.filter((entry) => !gone.has(entry.id))); setSelected([]); } },
    ]);
  };
  const parentId = path[path.length - 1] ?? null;
  const goBack = () => (selected.length ? setSelected([]) : path.length ? setPath(path.slice(0, -1)) : onClose());
  useImperativeHandle(ref, () => ({ handleBack: goBack }));
  const items = childrenOf(entries, parentId);
  const options: [IconName, string, (entry: OnlineEntry) => void][] = [
    ["create-outline", "Rename", setRenaming],
    ["arrow-forward-outline", "Move", (entry) => setTransfer({ entry, copy: false })],
    ["copy-outline", "Copy", (entry) => setTransfer({ entry, copy: true })],
    ["globe-outline", "Open link in browser", (entry) => onOpenPage(entry.pageUrl ?? entry.url ?? "")],
    ["download-outline", "Download", onDownload],
  ];
  return (
    <SafeAreaView style={styles.screen}>
      {selected.length ? (
        <View style={styles.header}>
          <Button icon="close" label="Clear selection" onPress={() => setSelected([])} />
          <Text style={styles.title}>{selected.length} selected</Text>
          <Button icon="ellipsis-vertical" label="More" onPress={() => setMore(true)} />
        </View>
      ) : <View style={styles.header}>
        <Button icon="arrow-back" label="Back" onPress={goBack} />
        <Text numberOfLines={1} style={styles.title}>{entries.find((entry) => entry.id === parentId)?.name ?? "Online Library"}</Text>
        <Button icon="download-outline" label="Downloads" onPress={onDownloads} />
        <Button icon="add" label="Add link" onPress={onAddLink} />
        <Button icon="settings-outline" label="Settings" onPress={onSettings} />
      </View>}
      {more ? (
        <Modal transparent animationType="fade" onRequestClose={() => setMore(false)} statusBarTranslucent>
          <Pressable style={styles.shade} onPress={() => setMore(false)}><View style={styles.card}><Pressable style={styles.option} onPress={remove}><Ionicons name="trash-outline" size={20} color="#EEEEEE" /><Text style={styles.name}>Delete</Text></Pressable></View></Pressable>
        </Modal>
      ) : null}
      <ScrollView>
        {items.map((entry) => <Row key={entry.id} entry={entry} count={childrenOf(entries, entry.id).length} folderStyles={folderStyles} location={["Online Library", ...path.map((id) => entries.find((item) => item.id === id)?.name ?? "")].join("/")} size={withContents(entry.id).reduce((total, id) => total + (entries.find((item) => item.id === id)?.size ?? 0), 0)} selected={selected.includes(entry.id)} onLongPress={() => toggle(entry.id)} onPress={() => (selected.length ? toggle(entry.id) : entry.kind === "folder" ? setPath([...path, entry.id]) : onPlay(entry))} onMenu={entry.kind === "video" && !selected.length ? () => setMenu(entry) : undefined} />)}
        {items.length ? null : <Text style={styles.empty}>Nothing saved here yet. Play a link, then tap the save button.</Text>}
      </ScrollView>
      {menu ? (
        <Modal transparent animationType="fade" onRequestClose={() => setMenu(null)} statusBarTranslucent>
          <Pressable style={styles.shade} onPress={() => setMenu(null)}><View style={styles.card}>
            {options.map(([icon, label, run]) => <Pressable key={label} style={styles.option} onPress={() => { setMenu(null); run(menu); }}><Ionicons name={icon} size={20} color="#EEEEEE" /><Text style={styles.name}>{label}</Text></Pressable>)}
          </View></Pressable>
        </Modal>
      ) : null}
      {renaming ? <NameDialog title="Rename" initial={renaming.name} onCancel={() => setRenaming(null)} onDone={(name) => { onChange((all) => all.map((entry) => (entry.id === renaming.id ? { ...entry, name } : entry))); setRenaming(null); }} /> : null}
      {transfer ? <OnlinePicker title={transfer.copy ? "Copy" : "Move"} actionLabel={transfer.copy ? "COPY HERE" : "MOVE HERE"} entries={entries} onChange={onChange} onCancel={() => setTransfer(null)} onPick={(target) => { onChange((all) => (transfer.copy ? [...all, { ...transfer.entry, id: newEntryId(), parentId: target }] : all.map((entry) => (entry.id === transfer.entry.id ? { ...entry, parentId: target } : entry)))); setTransfer(null); }} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: tint("#000000") },
  screen: { ...StyleSheet.absoluteFill, zIndex: 80, elevation: 80, backgroundColor: tint("#000000") },
  header: { height: 62, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 4 },
  title: { flex: 1, color: "#FFFFFF", fontSize: 20 },
  button: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  strip: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, backgroundColor: tint("#1C1C1E") },
  crumbs: { color: "#8D8D93", fontSize: 13, padding: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8 },
  folderIcon: { width: 112, textAlign: "center" },
  thumbnail: { width: 112, height: 66, borderRadius: 8, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: tint("#1C1C1E") },
  duration: { position: "absolute", right: 4, bottom: 4, color: "#FFFFFF", fontSize: 10, backgroundColor: "#000000BB", paddingHorizontal: 4, borderRadius: 3 },
  name: { color: "#EEEEEE", fontSize: 14 },
  detail: { color: "#8D8D93", fontSize: 12, marginTop: 3 },
  chip: { alignSelf: "flex-start", marginTop: 5, color: "#BBBBBB", fontSize: 11, backgroundColor: tint("#2A2A2E"), paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  empty: { color: "#8D8D93", textAlign: "center", margin: 40 },
  bottom: { flexDirection: "row", alignItems: "center", gap: 14, padding: 12 },
  create: { alignItems: "center", paddingHorizontal: 8 },
  createText: { color: "#EEEEEE", fontSize: 11, marginTop: 2 },
  primary: { flex: 1, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: ACCENT },
  primaryText: { color: "#FFFFFF", fontWeight: "700" },
  shade: { flex: 1, justifyContent: "center", padding: 28, backgroundColor: "#000000AA" },
  card: { borderRadius: 16, padding: 18, backgroundColor: tint("#1C1C1E") },
  cardTitle: { color: "#FFFFFF", fontSize: 17, marginBottom: 12 },
  input: { color: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: ACCENT, paddingVertical: 6 },
  cardButtons: { flexDirection: "row", justifyContent: "flex-end", gap: 28, marginTop: 18 },
  action: { color: ACCENT, fontWeight: "700" },
  option: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12 },
});
