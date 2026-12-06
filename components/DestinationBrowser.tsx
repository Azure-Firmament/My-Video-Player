import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type ScrollViewInstance,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import {
  createFolder,
  getStorageVolumes,
  listFolders,
  volumeLabel,
  type StorageFolder,
  type StorageVolume,
} from "@/modules/all-files-access";

type DestinationMode = "move" | "copy";
type Breadcrumb = { label: string; path: string | null };
type Props = {
  mode: DestinationMode;
  selectedCount: number;
  selectedParentDirs: string[];
  onConfirm: (path: string) => void;
  onClose: () => void;
};

const colors = {
  background: "#000000",
  blue: "#4A86E8",
  text: "#EEEEEE",
  secondary: "#8D8D93",
  folder: "#3D4550",
  line: "#2A2A2E",
  green: "#3DDC84",
  greenTrack: "#0F2A1A",
  dialog: "#252529",
  input: "#121212",
};
const DECIMAL_GB = 1_000_000_000;

export function FolderShape() {
  return <Svg width={65} height={49} viewBox="0 0 65 49"><Path fill={colors.folder} d="M5 7V5C5 2.239 7.239 0 10 0H23C25.2 0 27.2 1.1 28.7 2.9L32 7H60C62.761 7 65 9.239 65 12V44C65 46.761 62.761 49 60 49H5C2.239 49 0 46.761 0 44V12C0 9.239 2.239 7 5 7Z" /></Svg>;
}

function formatGigabytes(bytes: number): string {
  return (bytes / DECIMAL_GB).toFixed(2);
}

function childPath(parent: string, name: string): string {
  return `${parent.replace(/\/+$/, "")}/${name}`;
}

function createErrorMessage(error: string | undefined): string {
  if (error === "invalid_name") return "Enter a valid folder name";
  if (error === "exists") return "A folder with this name already exists";
  return "Couldn’t create the folder";
}

export default function DestinationBrowser({ mode, selectedCount, selectedParentDirs, onConfirm, onClose }: Props) {
  const [pathStack, setPathStack] = useState<Breadcrumb[]>([{ label: "Storage", path: null }]);
  const [volumes, setVolumes] = useState<StorageVolume[]>([]);
  const [volumesLoading, setVolumesLoading] = useState(true);
  const [volumeLoadFailed, setVolumeLoadFailed] = useState(false);
  const [folderListing, setFolderListing] = useState<{ path: string; status: "success" | "error"; folders: StorageFolder[] } | null>(null);
  const [createVisible, setCreateVisible] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  const { width: windowWidth } = useWindowDimensions();
  const breadcrumbRef = useRef<ScrollViewInstance | null>(null);
  const current = pathStack[pathStack.length - 1];
  const currentPath = current?.path ?? null;
  const atStorage = currentPath === null;
  const folderListingMatchesPath = currentPath !== null && folderListing?.path === currentPath;
  const folders = folderListingMatchesPath ? folderListing.folders : [];
  const foldersLoading = currentPath !== null && !folderListingMatchesPath;
  const foldersLoadFailed = folderListingMatchesPath && folderListing.status === "error";
  const moveDisabledForSource = mode === "move"
    && selectedParentDirs.length > 0
    && selectedParentDirs.every((path) => path === currentPath);

  useEffect(() => {
    let active = true;
    getStorageVolumes()
      .then((result) => {
        if (active) setVolumes([...result].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)));
      })
      .catch(() => { if (active) setVolumeLoadFailed(true); })
      .finally(() => { if (active) setVolumesLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (currentPath === null) return;
    let active = true;
    listFolders(currentPath)
      .then((result) => { if (active) setFolderListing({ path: currentPath, status: "success", folders: result }); })
      .catch(() => { if (active) setFolderListing({ path: currentPath, status: "error", folders: [] }); });
    return () => { active = false; };
  }, [currentPath]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => breadcrumbRef.current?.scrollToEnd({ animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [pathStack, windowWidth]);

  const goBack = () => {
    if (createVisible) {
      setCreateVisible(false);
      setCreateError("");
      return;
    }
    if (pathStack.length > 1) setPathStack((previous) => previous.slice(0, -1));
    else onClose();
  };

  const openVolume = (volume: StorageVolume, label: string) => {
    setPathStack([{ label: "Storage", path: null }, { label, path: volume.path }]);
  };

  const openFolder = (folder: StorageFolder) => {
    if (currentPath === null) return;
    setPathStack((previous) => [...previous, { label: folder.name, path: folder.path || childPath(currentPath, folder.name) }]);
  };

  const makeFolder = async () => {
    if (currentPath === null || creating) return;
    setCreating(true);
    setCreateError("");
    try {
      const name = folderName.trim();
      const result = await createFolder(currentPath, name);
      if (!result.success) {
        setCreateError(createErrorMessage(result.error ?? undefined));
        return;
      }
      const newPath = result.path || childPath(currentPath, name);
      const refreshed = await listFolders(currentPath);
      setFolderListing({ path: currentPath, status: "success", folders: refreshed });
      setPathStack((previous) => [...previous, { label: name, path: newPath }]);
      setFolderName("");
      setCreateVisible(false);
    } catch {
      setCreateError("Couldn’t create the folder");
    } finally {
      setCreating(false);
    }
  };

  const chooseVolumeLabel = (volume: StorageVolume, index: number) => {
    const removableBefore = volumes.slice(0, index).filter((item) => !item.isPrimary).length;
    return volumeLabel(volume, removableBefore);
  };

  const renderVolume = (volume: StorageVolume, index: number) => {
    const label = chooseVolumeLabel(volume, index);
    const ratio = volume.totalBytes > 0 ? Math.max(0, Math.min(1, volume.usedBytes / volume.totalBytes)) : 0;
    return (
      <Pressable key={volume.path} accessibilityRole="button" accessibilityLabel={`Open ${label}`} style={styles.volumeRow} onPress={() => openVolume(volume, label)}>
        <View style={styles.volumeInfo}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.volumeName}>{label}</Text>
          <View style={styles.volumeStats}>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={styles.volumeStatsText}>{formatGigabytes(volume.usedBytes)} GB of {formatGigabytes(volume.totalBytes)} GB used</Text>
            <Ionicons name="chevron-forward" size={20} color={colors.secondary} />
          </View>
        </View>
        <View style={styles.volumeTrack}><View style={[styles.volumeFill, { width: `${ratio * 100}%` }]} /></View>
      </Pressable>
    );
  };

  const renderFolder = (folder: StorageFolder) => (
    <Pressable key={folder.path} accessibilityRole="button" accessibilityLabel={`Open folder ${folder.name}`} style={styles.folderRow} onPress={() => openFolder(folder)}>
      <View style={styles.folderIcon}><FolderShape /></View>
      <View style={styles.folderInfo}>
        <Text numberOfLines={1} style={styles.folderName}>{folder.name}</Text>
        <Text style={styles.folderCount}>{folder.folderCount === 1 ? "1 folder" : `${folder.folderCount} folders`}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.secondary} />
    </Pressable>
  );

  return (
    <Modal visible animationType="slide" onRequestClose={goBack} statusBarTranslucent>
      <SafeAreaView style={styles.screen} edges={["top", "left", "right", "bottom"]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} style={styles.headerBack}>
            <Ionicons name="arrow-back" size={24} color={colors.text} />
          </Pressable>
          <Text style={styles.headerTitle}>{mode === "move" ? "Move" : "Copy"}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close destination browser" onPress={onClose} style={styles.headerClose}>
            <Ionicons name="close" size={24} color={colors.text} />
          </Pressable>
        </View>

        <View style={styles.selectionStrip}>
          <Ionicons name="film-outline" size={18} color={colors.secondary} />
          <Text style={styles.selectionText}>{selectedCount} {selectedCount === 1 ? "item" : "items"} selected</Text>
        </View>

        <ScrollView
          ref={breadcrumbRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.breadcrumbScroll}
          contentContainerStyle={styles.breadcrumbContent}
          onContentSizeChange={() => breadcrumbRef.current?.scrollToEnd({ animated: false })}
        >
          {pathStack.map((segment, index) => {
            const isCurrent = index === pathStack.length - 1;
            return (
              <View key={`${segment.label}-${index}`} style={styles.breadcrumbSegment}>
                {index > 0 ? <Ionicons name="caret-forward" size={9} color={colors.text} style={styles.breadcrumbSeparator} /> : null}
                {isCurrent ? (
                  <Text numberOfLines={1} style={styles.breadcrumbCurrent}>{segment.label}</Text>
                ) : (
                  <Pressable accessibilityRole="button" onPress={() => setPathStack((previous) => previous.slice(0, index + 1))}>
                    <Text numberOfLines={1} style={styles.breadcrumbAncestor}>{segment.label}</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </ScrollView>

        <View style={styles.content}>
          {atStorage ? (
            volumesLoading ? <View style={styles.center}><ActivityIndicator size="large" color={colors.blue} /></View>
              : volumeLoadFailed ? <View style={styles.center}><Text style={styles.emptyText}>Can’t open storage</Text></View>
                : volumes.length ? <ScrollView contentContainerStyle={styles.volumeList}>{volumes.map(renderVolume)}</ScrollView>
                  : <View style={styles.center}><Text style={styles.emptyText}>No storage volumes found</Text></View>
          ) : foldersLoading ? (
            <View style={styles.center}><ActivityIndicator size="large" color={colors.blue} /></View>
          ) : foldersLoadFailed ? (
            <View style={styles.center}><Text style={styles.emptyText}>Can’t open this folder</Text></View>
          ) : folders.length ? (
            <ScrollView contentContainerStyle={styles.folderList}>{folders.map(renderFolder)}</ScrollView>
          ) : (
            <View style={styles.center}><Text style={styles.emptyText}>No folders</Text></View>
          )}
        </View>

        <View style={styles.bottomBar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Create new folder" disabled={atStorage} onPress={() => { setFolderName(""); setCreateError(""); setCreateVisible(true); }} style={[styles.createAction, atStorage && styles.disabled]}>
            <Ionicons name="folder-open-outline" size={24} color={colors.text} />
            <View style={styles.createPlus}><Ionicons name="add" size={13} color={colors.text} /></View>
            <Text style={styles.createLabel}>CREATE</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={atStorage || moveDisabledForSource}
            onPress={() => { if (currentPath !== null) onConfirm(currentPath); }}
            style={[styles.confirmButton, (atStorage || moveDisabledForSource) && styles.disabled]}
          >
            <Text style={styles.confirmText}>{mode === "move" ? "MOVE HERE" : "COPY HERE"}</Text>
          </Pressable>
        </View>

        <Modal transparent visible={createVisible} animationType="fade" onRequestClose={() => { setCreateVisible(false); setCreateError(""); }}>
          <View style={styles.dialogBackdrop}>
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>New folder</Text>
              <TextInput
                value={folderName}
                onChangeText={(value) => { setFolderName(value); setCreateError(""); }}
                placeholder="Folder name"
                placeholderTextColor={colors.secondary}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => void makeFolder()}
                style={styles.dialogInput}
              />
              {createError ? <Text style={styles.dialogError}>{createError}</Text> : null}
              <View style={styles.dialogActions}>
                <Pressable disabled={creating} onPress={() => { setCreateVisible(false); setCreateError(""); }}>
                  <Text style={styles.dialogCancel}>Cancel</Text>
                </Pressable>
                <Pressable disabled={creating} onPress={() => void makeFolder()}>
                  {creating ? <ActivityIndicator size="small" color={colors.blue} /> : <Text style={styles.dialogCreate}>Create</Text>}
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { height: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 16 },
  headerBack: { width: 44, height: 48, alignItems: "flex-start", justifyContent: "center" },
  headerTitle: { flex: 1, color: colors.text, fontSize: 22, fontWeight: "500", marginLeft: 8 },
  headerClose: { width: 32, height: 48, alignItems: "flex-end", justifyContent: "center" },
  selectionStrip: { height: 30, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 16, backgroundColor: colors.line },
  selectionText: { color: colors.text, fontSize: 15 },
  breadcrumbScroll: { flexGrow: 0, flexShrink: 0 },
  breadcrumbContent: { minHeight: 48, alignItems: "center", paddingHorizontal: 16, paddingVertical: 12 },
  breadcrumbSegment: { flexDirection: "row", alignItems: "center" },
  breadcrumbSeparator: { marginHorizontal: 10 },
  breadcrumbAncestor: { color: colors.text, fontSize: 17 },
  breadcrumbCurrent: { color: colors.blue, fontSize: 17 },
  content: { flex: 1, minHeight: 0 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyText: { color: colors.secondary, fontSize: 15 },
  volumeList: { paddingHorizontal: 16, paddingBottom: 12 },
  volumeRow: { height: 86, justifyContent: "space-evenly", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  volumeInfo: { flexDirection: "row", alignItems: "center", gap: 9 },
  volumeName: { flex: 1, color: colors.text, fontSize: 22, fontWeight: "700" },
  volumeStats: { maxWidth: "63%", flexDirection: "row", alignItems: "center", gap: 2 },
  volumeStatsText: { color: colors.secondary, fontSize: 15, flexShrink: 1, textAlign: "right" },
  volumeTrack: { height: 5, borderRadius: 3, backgroundColor: colors.greenTrack, overflow: "hidden" },
  volumeFill: { height: "100%", borderRadius: 3, backgroundColor: colors.green },
  folderList: { paddingHorizontal: 16, paddingBottom: 14 },
  folderRow: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: 19, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  folderIcon: { width: 65, height: 49, alignItems: "center", justifyContent: "center" },
  folderInfo: { flex: 1, minWidth: 0, justifyContent: "center" },
  folderName: { color: colors.text, fontSize: 20 },
  folderCount: { color: colors.secondary, fontSize: 15, marginTop: 2 },
  bottomBar: { minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, backgroundColor: colors.background, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  createAction: { width: 72, minHeight: 52, alignItems: "center", justifyContent: "center" },
  createPlus: { position: "absolute", top: 6, right: 16, width: 14, height: 14, borderRadius: 7, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
  createLabel: { color: colors.text, fontSize: 13, fontWeight: "600", marginTop: 2 },
  confirmButton: { width: 140, height: 42, borderRadius: 4, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  confirmText: { color: colors.text, fontSize: 16, fontWeight: "700", letterSpacing: 1.5 },
  disabled: { opacity: 0.4 },
  dialogBackdrop: { flex: 1, justifyContent: "center", paddingHorizontal: 24, backgroundColor: "rgba(0,0,0,0.68)" },
  dialog: { padding: 20, borderRadius: 18, backgroundColor: colors.dialog },
  dialogTitle: { color: colors.text, fontSize: 18, fontWeight: "700", marginBottom: 14 },
  dialogInput: { minHeight: 46, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.input, color: colors.text, fontSize: 15 },
  dialogError: { color: "#FF747F", fontSize: 12, marginTop: 8 },
  dialogActions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 24, marginTop: 22 },
  dialogCancel: { color: colors.text, fontSize: 14, fontWeight: "700" },
  dialogCreate: { color: colors.blue, fontSize: 14, fontWeight: "700" },
});
