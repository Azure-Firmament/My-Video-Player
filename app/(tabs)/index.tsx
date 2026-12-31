import { Ionicons, MaterialCommunityIcons as MCI } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import * as MediaLibrary from "expo-media-library/legacy";
import { Lexend_400Regular, Lexend_500Medium } from "@expo-google-fonts/lexend";
import { useFonts } from "expo-font";
import Constants from "expo-constants";
import { useVideoPlayer, VideoView } from "expo-video";
import { StatusBar } from "expo-status-bar";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import * as NavigationBar from "expo-navigation-bar";
import { useFocusEffect } from "expo-router";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  Dimensions,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  StatusBar as NativeStatusBar,
  Platform,
  PixelRatio,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Image,
  View,
  type ScaledSize,
  useWindowDimensions,
} from "react-native";
import Slider from "@react-native-community/slider";
import * as Brightness from "expo-brightness";
import * as ScreenOrientation from "expo-screen-orientation";
import * as VideoThumbnails from "expo-video-thumbnails";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { ACCENT, ACCENT_SEEK, ACCENT_SELECTED, ACCENT_SOFT, accentAlpha, tint, DYNAMIC_COLOUR_ENABLED, DYNAMIC_COLOUR_SUPPORTED } from "@/lib/theme";
import { OnlineLibraryScreen, OnlinePicker, type OnlineLibraryHandle } from "@/components/online-library";
import { loadOnlineEntries, newEntryId, saveOnlineEntries, type OnlineEntry, type OnlineSource } from "@/lib/online-library";
import { videoThumbnail } from "@/modules/web-video-browser";
import { DownloadsScreen, useDownloads } from "@/components/downloads";
import DynamicColour from "@/modules/dynamic-colour";
import { WebVideoBrowserScreen, type WebVideoBrowserScreenHandle } from "@/components/web-video-browser-screen";
import type { FoundVideo } from "@/modules/web-video-browser";
import { getVideoMetadata, refreshVideoMetadataAfterThumbnailError, type VideoMetadata } from "@/lib/video-metadata-cache";
import {
  extensionOf,
  realVideoPath,
  safUriToRealPath,
  formatDuration,
  chooseAndScanFolder,
  scanDeviceVideos,
  sortVideos,
  type LibraryLayout,
  type LibraryMode,
  type MediaField,
  type PlayerVideo,
  type SortKey,
  type VideoFolder,
  type FolderScanDebug,
  STANDARD_EXTENSIONS,
} from "@/lib/media";
import {
  DEFAULT_SETTINGS,
  defaultLocalData,
  findLastPlayedUnfinishedVideoId,
  isNewVideo,
  isPlayHistoryVideoFinished,
  loadLocalData,
  moveVideoHistoryEntries,
  normalizeSettings,
  removeVideoHistoryEntries,
  saveLocalData,
  type LibrarySettings,
  type LocalLibraryData,
  type MarkState,
  type RecycleBinEntry,
} from "@/lib/library-settings";
import { loadCachedLibrary, saveCachedLibrary, type GrantedFolder } from "@/lib/media-cache";
import { scanAllFilesStorage } from "@/lib/all-files-scan";
import {
  clearPendingExternalVideo,
  getPendingExternalVideo,
  isExternalVideo,
  subscribeToPendingExternalVideo,
  type PendingExternalVideo,
} from "@/lib/external-video";
import {
  cancelFilenSettingsBackupQueue,
  clearFilenBackupStatus,
  DEFAULT_FILEN_BACKUP_STATUS,
  completeFilenSignInTimingSession,
  createFilenSignInTimingSession,
  failFilenSignInTimingSession,
  findFilenSettingsBackup,
  filenSignInErrorMessage,
  getFilenKeyDerivationMode,
  getLastFilenSignInTiming,
  getStoredFilenAccountEmail,
  subscribeToFilenKeyDerivationMode,
  subscribeToFilenSignInTiming,
  queueFilenSettingsBackup,
  recordFilenBackupRestoreStatus,
  readFilenBackupStatus,
  signInToFilenAccount,
  signOutFromFilenAccount,
  type FilenBackupStatus,
  type FilenSettingsBackup,
  type FilenSignInTiming,
} from "@/lib/filen-account";
import { addPipActionListener, addTransferProgressListener, cancelTransfer, captureVideoFrame, checkConflicts, clearPipActions, configureLegacyPictureInPicture, createFolder, deleteEntries, getAllFilesStorageRoots, isAllFilesAccessGranted, openAllFilesAccessSettings, renameEntry, setPipActions, transferEntries, type PipActionEvent, type TransferConflictPolicy, type TransferMode, type TransferProgressEvent } from "@/modules/all-files-access";
import DestinationBrowser, { FolderShape } from "@/components/DestinationBrowser";

const ACTION_TIP_AUTO_HIDE_MS = 1000;
const ACTION_TIP_MIN_AFTER_RELEASE_MS = 500;
const QUICK_SPEED_LONG_PRESS_MS = 400;
const QUICK_SPEED_STEP_DISTANCE_DP = 40;
const QUICK_SPEED_COLLAPSE_MS = 1500;
const ZOOM_LABEL_HIDE_MS = 1000;
const QUICK_SPEED_STEPS = [0.25, 0.5, 1, 1.5, 2, 2.5, 3, 4] as const;
const QUICK_SPEED_START_INDEX = QUICK_SPEED_STEPS.indexOf(2);
const PLAYER_PREFS_KEY = "player-preferences.v1";
function isStreamVideo(video: { id: string }): boolean { return video.id.startsWith("external:stream-"); }
function streamContentType(uri: string): "hls" | "dash" | "progressive" {
  const path = uri.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith(".m3u8")) return "hls";
  if (path.endsWith(".mpd")) return "dash";
  return "progressive";
}
type StreamSource = Omit<OnlineSource, "url">;
const streamSources = new Map<string, StreamSource>();
// Returns "direct" for a video link; anything else is treated as a web page.
async function inspectStreamLink(link: string): Promise<{ direct: boolean; contentType?: StreamSource["contentType"] }> {
  if (/\.(mp4|m3u8|mpd|webm|mkv|mov|m4v|avi|ts|3gp|flv)$/i.test(link.split(/[?#]/)[0])) return { direct: true };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 6000);
  try {
    const response = await fetch(link, { method: "HEAD", signal: abort.signal });
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type.includes("mpegurl")) return { direct: true, contentType: "hls" };
    if (type.includes("dash+xml")) return { direct: true, contentType: "dash" };
    return { direct: type.startsWith("video/") };
  } catch {
    return { direct: false };
  } finally {
    clearTimeout(timer);
  }
}
const playerPrefs: { loop: number; shuffle: boolean; speed: number; fit: ZoomMode; brightness: number | null } = { loop: 0, shuffle: false, speed: 1, fit: "fit", brightness: null };
function savePlayerPrefs(patch: Partial<typeof playerPrefs>) {
  Object.assign(playerPrefs, patch);
  void AsyncStorage.setItem(PLAYER_PREFS_KEY, JSON.stringify(playerPrefs)).catch(() => {});
}
async function loadPlayerPrefs() {
  try {
    const raw = await AsyncStorage.getItem(PLAYER_PREFS_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    if (!saved) return;
    if (saved.loop === 0 || saved.loop === 1 || saved.loop === 2) playerPrefs.loop = saved.loop;
    if (typeof saved.shuffle === "boolean") playerPrefs.shuffle = saved.shuffle;
    if (typeof saved.speed === "number" && saved.speed >= 0.1 && saved.speed <= 8) playerPrefs.speed = saved.speed;
    if (["fit", "stretch", "crop", "native"].includes(saved.fit)) playerPrefs.fit = saved.fit;
    if (typeof saved.brightness === "number" && saved.brightness >= 0.05 && saved.brightness <= 1) playerPrefs.brightness = saved.brightness;
  } catch {}
}

function formatFilenSignInTimingValue(milliseconds: number | null): string {
  return milliseconds === null ? "—" : `${(milliseconds / 1000).toFixed(1)}s`;
}

function formatFilenSignInTiming(timing: FilenSignInTiming | null): string {
  if (!timing) return "No sign-in yet";
  const elapsed = formatFilenSignInTimingValue(timing.totalMs);
  const status = timing.status === "failed"
    ? `Failed after ${elapsed}`
    : timing.status === "success" ? `Completed after ${elapsed}` : `In progress${timing.activePhase ? ` · ${timing.activePhase}` : ""}`;
  const phases = timing.phasesReached.length ? timing.phasesReached.join(" → ") : "none";
  const parts = [
    status,
    `phases reached: ${phases}`,
    `SDK/polyfills ${formatFilenSignInTimingValue(timing.sdkRuntimeMs)}`,
    `instance ${formatFilenSignInTimingValue(timing.sdkInstanceMs)}`,
    `login ${formatFilenSignInTimingValue(timing.loginMs)}`,
    `network ${timing.loginRequestCount} req/${formatFilenSignInTimingValue(timing.loginNetworkMs)}`,
    `login−network ${formatFilenSignInTimingValue(timing.loginLocalEstimateMs)}`,
    `post-login ${formatFilenSignInTimingValue(timing.postLoginMs)}`,
  ];
  if (timing.authVersion !== null) parts.push(`Auth version: ${timing.authVersion}`);
  return parts.join(" · ");
}

type PlayerTapDiagnostic = {
  zone: "left" | "middle" | "right" | "none";
  gesture: "single" | "double" | "long-press" | "unrecognized";
  controlsBefore: boolean;
  controlsAfter: boolean;
  handlerRan: boolean;
  handler: string;
};
type PiPSignalSource = "videoView" | "windowSize";
type TransferConflictState = {
  mode: TransferMode;
  sources: string[];
  destinationPath: string;
  unsupportedCount: number;
  conflictCount: number;
};
type TransferProgressState = TransferProgressEvent & { mode: TransferMode; unsupportedCount: number };
type PlayedTimeMetadata = { kind: "playedTime"; timestamp: number };
type VideoMetadataLineItem = string | PlayedTimeMetadata;
type VideoListChip = { key: string; label: string };
type FolderVideoFinishCount = { directTotal: number; directFinished: number; subtreeTotal: number; subtreeFinished: number };
const RECYCLE_BIN_DIRECTORY_NAME = ".MyVideoPlayer-Recycle";
const FILEN_ACCOUNT_AVATAR_STOPS = ["#267EA8", "#2783AC", "#2989B1", "#2B8FB5", "#2D95B9", "#309BBC", "#32A0BF", "#34A5C2", "#36AAC4", "#38AFC6", "#3AB4C8", "#3CB9CA"] as const;
type SideTap = { side: "left" | "right"; controlsBefore: boolean; startPosition: number };
type SideSeekSequence = { side: "left" | "right"; controlsBefore: boolean; basePosition: number; targetPosition: number; seeks: number };

function createTransferOperationId() { return `transfer-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
function getRecycleBinDeletedAt() { return Date.now(); }
function currentPipDiagnosticTime() { return new Date().toLocaleTimeString(); }
function setPlayerTime(player: ReturnType<typeof useVideoPlayer>, value: number) { player.currentTime = value; }
function setPlayerRate(player: ReturnType<typeof useVideoPlayer>, value: number) { if (player.playbackRate !== value) player.playbackRate = value; }
function setPlayerVolume(player: ReturnType<typeof useVideoPlayer>, value: number) { player.volume = value; }
function formatSeekReadoutTime(seconds: number): string {
  const formatted = formatDuration(Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  const parts = formatted.split(":");
  return parts.length === 2 ? `${parts[0].padStart(2, "0")}:${parts[1]}` : formatted;
}
function formatSeekReadoutDelta(seconds: number): string {
  return `${seconds >= 0 ? "+" : "−"}${formatSeekReadoutTime(Math.abs(seconds))}`;
}
type QuickSpeedPillMode = "steps" | "playing" | null;
type ZoomMode = "fit" | "stretch" | "crop" | "native" | "custom";
type SeekReadout = { target: number; delta: number };
type LevelIndicator = { kind: "brightness" | "volume"; level: number };
type SideSeekIndicator = { direction: -1 | 1; seconds: number };

class QuickSpeedController {
  private active = false;
  private startX = 0;
  private previousRate: number | null = null;
  private index = QUICK_SPEED_START_INDEX;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private controlsBefore = false;
  private locked = false;
  private tapHandler: ((x: number) => void) | null = null;
  longPressRecognized = false;

  constructor(
    private readonly player: ReturnType<typeof useVideoPlayer>,
    private readonly onDiagnostic: (value: PlayerTapDiagnostic) => void,
    private readonly setIndex: (value: number) => void,
    private readonly setPillMode: (value: QuickSpeedPillMode) => void,
  ) {}

  get isActive() { return this.active; }

  setLocked(locked: boolean) { this.locked = locked; }
  setTapHandler(handler: ((x: number) => void) | null) { this.tapHandler = handler; }
  prepareTouch(controlsBefore: boolean) { this.controlsBefore = controlsBefore; this.longPressRecognized = false; }
  handleTap(x: number) { this.tapHandler?.(x); }

  start(x: number, width: number) {
    this.longPressRecognized = true;
    const zone = x < width / 3 ? "left" : x > (width * 2) / 3 ? "right" : "middle";
    const canStart = this.player.playing && !this.locked;
    this.onDiagnostic({ zone, gesture: "long-press", controlsBefore: this.controlsBefore, controlsAfter: this.controlsBefore, handlerRan: true, handler: canStart ? "quick-speed-long-press" : this.locked ? "quick-speed-ignored-locked" : "quick-speed-ignored-paused" });
    if (!canStart || this.active) return;
    this.active = true;
    this.startX = x;
    this.previousRate = this.player.playbackRate;
    this.index = QUICK_SPEED_START_INDEX;
    this.setIndex(this.index);
    this.setPillMode("steps");
    setPlayerRate(this.player, QUICK_SPEED_STEPS[this.index]);
    this.scheduleCollapse();
  }

  move(x: number) {
    if (!this.active) return;
    const stepDelta = Math.trunc((x - this.startX) / QUICK_SPEED_STEP_DISTANCE_DP);
    const nextIndex = Math.max(0, Math.min(QUICK_SPEED_STEPS.length - 1, QUICK_SPEED_START_INDEX + stepDelta));
    if (nextIndex === this.index) return;
    this.index = nextIndex;
    this.setIndex(nextIndex);
    this.setPillMode("steps");
    setPlayerRate(this.player, QUICK_SPEED_STEPS[nextIndex]);
    this.scheduleCollapse();
  }

  stop() {
    const wasActive = this.active;
    this.active = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const previousRate = this.previousRate;
    this.previousRate = null;
    if (wasActive && previousRate !== null) setPlayerRate(this.player, previousRate);
    this.setPillMode(null);
  }

  private scheduleCollapse() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.active) this.setPillMode("playing");
    }, QUICK_SPEED_COLLAPSE_MS);
  }
}

function createPlayerGesture(controller: QuickSpeedController, viewportWidth: number, zoom: PlayerZoomController) {
  const tap = Gesture.Tap().maxDuration(280).maxDistance(14).runOnJS(true)
    .onTouchesDown((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onTouchesUp((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onEnd((event) => { if (!zoom.multiTouchSequence) controller.handleTap(event.x); });
  const quickSpeed = Gesture.Pan()
    .activateAfterLongPress(QUICK_SPEED_LONG_PRESS_MS)
    .minPointers(1)
    .maxPointers(1)
    .runOnJS(true)
    .onTouchesDown((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onTouchesUp((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onStart((event) => { if (!zoom.multiTouchSequence) controller.start(event.x, viewportWidth); })
    .onUpdate((event) => controller.move(event.x))
    .onEnd(() => controller.stop())
    .onFinalize(() => controller.stop());
  const pinch = Gesture.Pinch().runOnJS(true)
    .onTouchesDown((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onTouchesUp((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onStart((event) => zoom.beginPinch(event.focalX, event.focalY))
    .onUpdate((event) => zoom.updatePinch(event.scale))
    .onFinalize(() => zoom.endPinch());
  const twoFingerPan = Gesture.Pan().minPointers(2).maxPointers(2).minDistance(1).runOnJS(true)
    .onTouchesDown((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onTouchesUp((event) => zoom.updateTouchCount(event.numberOfTouches))
    .onStart(() => zoom.beginPan())
    .onUpdate((event) => zoom.updatePan(event.translationX, event.translationY));
  return Gesture.Simultaneous(Gesture.Race(tap, quickSpeed), Gesture.Simultaneous(pinch, twoFingerPan));
}

class PlayerZoomController {
  mode: ZoomMode = "fit";
  customScale = 1;
  panX = 0;
  panY = 0;
  labelVisible = false;
  labelPercent = 100;
  multiTouchSequence = false;
  private touchCount = 0;
  private viewportWidth = 1;
  private viewportHeight = 1;
  private sourceWidthDp = 1;
  private sourceHeightDp = 1;
  private density = 1;
  private pinchActive = false;
  private pinchScale = 1;
  private pinchPanX = 0;
  private pinchPanY = 0;
  private pinchAnchorX = 0;
  private pinchAnchorY = 0;
  private panTranslationX = 0;
  private panTranslationY = 0;
  private pinchFocalX = 0;
  private pinchFocalY = 0;
  private labelTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onChange: (mode: ZoomMode) => void, private readonly onLabel: (visible: boolean, percent: number) => void) {}

  updateTouchCount(count: number) {
    if (count > 1) this.multiTouchSequence = true;
    else if (count === 1 && this.touchCount === 0) this.multiTouchSequence = false;
    this.touchCount = count;
  }

  setLayout(width: number, height: number, sourceWidth: number, sourceHeight: number, density: number) {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);
    this.density = Math.max(1, density);
    this.sourceWidthDp = sourceWidth > 0 ? sourceWidth / this.density : this.viewportWidth;
    this.sourceHeightDp = sourceHeight > 0 ? sourceHeight / this.density : this.viewportHeight;
    this.clampPan();
    this.updateLabelPercent();
    if (this.labelVisible) this.onLabel(true, this.labelPercent);
    this.onChange(this.mode);
  }

  setMode(mode: ZoomMode) {
    this.mode = mode;
    this.panX = 0;
    this.panY = 0;
    this.pinchActive = false;
    this.hideLabelNow();
    this.onChange(this.mode);
  }

  cycleMode() {
    const modes: ZoomMode[] = ["fit", "stretch", "crop", "native", "custom"];
    this.setMode(modes[(modes.indexOf(this.mode) + 1) % modes.length]);
  }

  beginPinch(focalX: number, focalY: number) {
    if (this.pinchActive) return;
    this.pinchActive = true;
    this.pinchScale = this.visualScale(this.mode);
    if (this.mode !== "custom") { this.panX = 0; this.panY = 0; }
    this.mode = "custom";
    this.customScale = this.clampScale(this.pinchScale);
    this.pinchScale = this.customScale;
    this.pinchPanX = this.panX;
    this.pinchPanY = this.panY;
    this.pinchAnchorX = this.panX;
    this.pinchAnchorY = this.panY;
    this.panTranslationX = 0;
    this.panTranslationY = 0;
    this.pinchFocalX = focalX - this.viewportWidth / 2;
    this.pinchFocalY = focalY - this.viewportHeight / 2;
    if (this.labelTimer) clearTimeout(this.labelTimer);
    this.labelTimer = null;
    this.labelVisible = true;
    this.updateLabelPercent();
    this.onLabel(true, this.labelPercent);
    this.onChange(this.mode);
  }

  updatePinch(relativeScale: number) {
    if (!this.pinchActive) return;
    const nextScale = this.clampScale(this.pinchScale * relativeScale);
    const ratio = nextScale / Math.max(0.0001, this.pinchScale);
    this.customScale = nextScale;
    this.pinchAnchorX = this.pinchFocalX + (this.pinchPanX - this.pinchFocalX) * ratio;
    this.pinchAnchorY = this.pinchFocalY + (this.pinchPanY - this.pinchFocalY) * ratio;
    this.panX = this.pinchAnchorX + this.panTranslationX;
    this.panY = this.pinchAnchorY + this.panTranslationY;
    this.clampPan();
    this.updateLabelPercent();
    this.onLabel(true, this.labelPercent);
    this.onChange(this.mode);
  }

  endPinch() {
    if (!this.pinchActive) return;
    this.pinchActive = false;
    if (this.labelTimer) clearTimeout(this.labelTimer);
    this.labelTimer = setTimeout(() => {
      this.labelTimer = null;
      this.labelVisible = false;
      this.onLabel(false, this.labelPercent);
    }, ZOOM_LABEL_HIDE_MS);
  }

  cancelActiveGestures() {
    this.touchCount = 0;
    this.multiTouchSequence = false;
    this.endPinch();
  }

  beginPan() {
    this.panTranslationX = 0;
    this.panTranslationY = 0;
    if (!this.pinchActive) { this.pinchAnchorX = this.panX; this.pinchAnchorY = this.panY; }
  }

  updatePan(translationX: number, translationY: number) {
    const bounds = this.panBounds();
    if (bounds.x <= 0 && bounds.y <= 0) return;
    this.panTranslationX = translationX;
    this.panTranslationY = translationY;
    this.panX = Math.max(-bounds.x, Math.min(bounds.x, this.pinchAnchorX + translationX));
    this.panY = Math.max(-bounds.y, Math.min(bounds.y, this.pinchAnchorY + translationY));
    this.onChange(this.mode);
  }

  dispose() { if (this.labelTimer) clearTimeout(this.labelTimer); this.labelTimer = null; }

  private fitScale() { return Math.min(this.viewportWidth / this.sourceWidthDp, this.viewportHeight / this.sourceHeightDp); }
  private cropScale() { return Math.max(this.viewportWidth / this.sourceWidthDp, this.viewportHeight / this.sourceHeightDp) / Math.max(0.0001, this.fitScale()); }
  private visualScale(mode: ZoomMode) {
    if (mode === "native") return 1 / Math.max(0.0001, this.fitScale());
    if (mode === "crop") return this.cropScale();
    if (mode === "stretch") return 1;
    return mode === "custom" ? this.customScale : 1;
  }
  private clampScale(value: number) { return Math.max(1, Math.min(5, value)); }
  private panBounds() {
    if (this.mode === "stretch" || this.mode === "fit") return { x: 0, y: 0 };
    const scale = this.visualScale(this.mode);
    return {
      x: Math.max(0, (this.sourceWidthDp * this.fitScale() * scale - this.viewportWidth) / 2),
      y: Math.max(0, (this.sourceHeightDp * this.fitScale() * scale - this.viewportHeight) / 2),
    };
  }
  private clampPan() {
    const bounds = this.panBounds();
    this.panX = Math.max(-bounds.x, Math.min(bounds.x, this.panX));
    this.panY = Math.max(-bounds.y, Math.min(bounds.y, this.panY));
  }
  private updateLabelPercent() { this.labelPercent = Math.max(1, Math.round(this.fitScale() * this.visualScale(this.mode) * 100)); }
  get renderScale() { return this.visualScale(this.mode); }
  private hideLabelNow() {
    if (this.labelTimer) clearTimeout(this.labelTimer);
    this.labelTimer = null;
    if (this.labelVisible) this.onLabel(false, this.labelPercent);
    this.labelVisible = false;
  }
}

const playerOrientationQueues = new WeakMap<object, Promise<void>>();
let videoOrientationQueue = Promise.resolve();
let pendingVideoOrientationCount = 0;
function enqueueVideoOrientation(operation: () => Promise<void>): Promise<void> {
  pendingVideoOrientationCount += 1;
  const queuedOperation = videoOrientationQueue.catch(() => {}).then(operation);
  const settledOperation = queuedOperation.finally(() => { pendingVideoOrientationCount = Math.max(0, pendingVideoOrientationCount - 1); });
  videoOrientationQueue = settledOperation.catch(() => {});
  return settledOperation;
}
function flipPlayerOrientation(player: object, fallbackLandscape: boolean, onError: () => void, isActive: () => boolean) {
  const previous = playerOrientationQueues.get(player) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => enqueueVideoOrientation(async () => {
    if (!isActive()) return;
    const current = await ScreenOrientation.getOrientationAsync();
    if (!isActive()) return;
    const isLandscape = current === ScreenOrientation.Orientation.LANDSCAPE_LEFT
      || current === ScreenOrientation.Orientation.LANDSCAPE_RIGHT
      || (current === ScreenOrientation.Orientation.UNKNOWN && fallbackLandscape);
    await ScreenOrientation.lockAsync(isLandscape ? ScreenOrientation.OrientationLock.PORTRAIT : ScreenOrientation.OrientationLock.LANDSCAPE);
  })).catch(onError);
  playerOrientationQueues.set(player, next);
}
function ensureVideoOrientation(isLandscape: boolean, fallbackLandscape: boolean, isActive: () => boolean): Promise<void> {
  return enqueueVideoOrientation(async () => {
    if (!isActive()) return;
    const current = await ScreenOrientation.getOrientationAsync();
    const currentIsLandscape = current === ScreenOrientation.Orientation.LANDSCAPE_LEFT
      || current === ScreenOrientation.Orientation.LANDSCAPE_RIGHT
      || (current === ScreenOrientation.Orientation.UNKNOWN && fallbackLandscape);
    if (!isActive() || currentIsLandscape === isLandscape) return;
    await ScreenOrientation.lockAsync(isLandscape ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT);
  });
}
function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}
function formatVideoResolution(width: number, height: number): string {
  const shorterSide = Math.min(width, height);
  if (shorterSide >= 2160) return "4K";
  if (shorterSide >= 1440) return "1440p";
  if (shorterSide >= 1080) return "1080p";
  if (shorterSide >= 720) return "720p";
  if (shorterSide >= 480) return "480p";
  if (shorterSide >= 360) return "360p";
  return `${shorterSide}p`;
}
function displayName(fileName: string): string {
  if (fileName.startsWith(".")) return fileName;
  const match = fileName.match(/^(.+)\.([A-Za-z0-9]{1,6})$/);
  return match?.[1] ? match[1] : fileName;
}
function fileNameWithoutFinalExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 && dot < fileName.length - 1 ? fileName.slice(0, dot) : fileName;
}
function parentDirectoryPath(path: string): string {
  const normalized = canonicalFolderKey(path).replace(/\/+$/, "");
  const separator = normalized.lastIndexOf("/");
  return separator > 0 ? normalized.slice(0, separator) : "/";
}
async function ensureRecycleRestoreFolder(volumeRoot: string, targetFolder: string): Promise<string | null> {
  try {
    const root = canonicalFolderKey(volumeRoot).replace(/\/+$/, "");
    const target = canonicalFolderKey(targetFolder).replace(/\/+$/, "");
    if (!root || (target !== root && !target.startsWith(`${root}/`))) return null;
    const rootInfo = await FileSystem.getInfoAsync(transferFileUri(root));
    if (!rootInfo.exists || !rootInfo.isDirectory) return null;
    let current = root;
    for (const segment of target.slice(root.length).split("/").filter(Boolean)) {
      const next = `${current}/${segment}`;
      let info = await FileSystem.getInfoAsync(transferFileUri(next));
      if (!info.exists) {
        const created = await createFolder(current, segment);
        if (!created.success && created.error !== "exists") return null;
      }
      info = await FileSystem.getInfoAsync(transferFileUri(next));
      if (!info.exists || !info.isDirectory) return null;
      current = next;
    }
    return current;
  } catch {
    return null;
  }
}
function formatRecycleBinSize(bytes: number): string {
  if (!bytes) return "0 MB";
  if (bytes >= 1024 ** 3) return `${Number((bytes / 1024 ** 3).toFixed(1))} GB`;
  return `${Number((bytes / 1024 ** 2).toFixed(1))} MB`;
}
function formatTransferSize(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  return safeBytes >= 1_000_000_000 ? `${(safeBytes / 1_000_000_000).toFixed(1)} GB` : `${(safeBytes / 1_000_000).toFixed(1)} MB`;
}
function transferFileUri(path: string): string {
  return `file://${path.split("/").map((part) => encodeURIComponent(part)).join("/")}`;
}
function screenshotBaseName(fileName: string): string {
  const finalDot = fileName.lastIndexOf(".");
  return finalDot > 0 && finalDot < fileName.length - 1 ? fileName.slice(0, finalDot) : fileName;
}

const C = {
  background: tint("#000000"), surface: tint("#121212"), raised: tint("#1F1F22"), line: tint("#2A2A2E"),
  text: "#EEEEEE", secondary: "#8D8D93", tertiary: "#6D6D73", blue: ACCENT, blueSoft: ACCENT_SOFT,
  red: "#F0455A", chip: tint("#3A3A3C"), folder: tint("#3D4550"),
};
const MODE_OPTIONS: { key: LibraryMode; label: string }[] = [
  { key: "all", label: "All folders" }, { key: "files", label: "Files" }, { key: "folders", label: "Folders" },
];
const LAYOUT_OPTIONS: { key: LibraryLayout; label: string }[] = [
  { key: "list", label: "List" }, { key: "grid", label: "Grid" },
];
const ZOOM_MODE_OPTIONS: { key: ZoomMode; label: string }[] = [
  { key: "fit", label: "Fit" }, { key: "stretch", label: "Stretch" },
  { key: "crop", label: "Crop" }, { key: "native", label: "100%" }, { key: "custom", label: "Custom" },
];
const SORT_OPTIONS: { key: SortKey; label: string; directions: [string, string] }[] = [
  { key: "title", label: "Title", directions: ["A–Z", "Z–A"] },
  { key: "date", label: "Date", directions: ["Oldest", "Newest"] },
  { key: "played", label: "Played time", directions: ["Oldest", "Newest"] },
  { key: "status", label: "Status", directions: ["Ascending", "Descending"] },
  { key: "length", label: "Length", directions: ["Shortest", "Longest"] },
  { key: "size", label: "Size", directions: ["Smallest", "Largest"] },
  { key: "resolution", label: "Resolution", directions: ["Lowest", "Highest"] },
  { key: "path", label: "Path", directions: ["A–Z", "Z–A"] },
  { key: "frameRate", label: "Frame rate", directions: ["Lowest", "Highest"] },
  { key: "type", label: "Type", directions: ["A–Z", "Z–A"] },
];
const SORT_GRID_COLUMNS = 5;
const FIELDS: { key: MediaField; label: string }[] = [
  { key: "thumbnail", label: "Thumbnail" }, { key: "length", label: "Length" },
  { key: "extension", label: "File extension" }, { key: "playTime", label: "Play time" },
  { key: "resolution", label: "Resolution" }, { key: "frameRate", label: "Frame rate" },
  { key: "path", label: "Path" }, { key: "size", label: "Size" }, { key: "date", label: "Date" },
];
function SortGlyph({ sort, color }: { sort: SortKey; color: string }) {
  const iconProps = { size: 21, color };
  switch (sort) {
    case "title": return <View style={styles.sortGlyphRow}><Text style={[styles.sortGlyphText, { color }]}>A/Z</Text><Ionicons name="arrow-down" size={15} color={color} /></View>;
    case "date": return <MCI name="calendar-month-outline" {...iconProps} />;
    case "played": return <View style={styles.sortGlyphStack}><MCI name="clock-outline" {...iconProps} /><Ionicons name="play" size={9} color={color} style={styles.glyphPlayOverlay} /></View>;
    case "status": return <View style={styles.sortGlyphStack}><MCI name="dots-circle" {...iconProps} /><Ionicons name="play" size={9} color={color} style={styles.glyphPlayOverlay} /></View>;
    case "length": return <MCI name="television-play" {...iconProps} />;
    case "size": return <MCI name="sd" {...iconProps} />;
    case "resolution": return <View style={[styles.hdGlyph, { borderColor: color }]}><Text style={[styles.hdGlyphText, { color }]}>HD</Text></View>;
    case "path": return <View style={styles.sortGlyphStack}><MCI name="file-marker-outline" {...iconProps} /><MCI name="map-marker" size={11} color={color} style={styles.glyphPlayOverlay} /></View>;
    case "frameRate": return <View style={styles.frameRateGlyph}><Text style={[styles.sortGlyphText, { color }]}>60</Text><View style={styles.frameBars}><View style={[styles.frameBar, { height: 5, backgroundColor: color }]} /><View style={[styles.frameBar, { height: 9, backgroundColor: color }]} /><View style={[styles.frameBar, { height: 6, backgroundColor: color }]} /></View></View>;
    case "type": return <MCI name="file-video-outline" {...iconProps} />;
  }
}

function relativePlayed(timestamp: number, now: number): string {
  const elapsed = Math.max(0, now - timestamp);
  if (elapsed < 60_000) return "just now";
  if (elapsed < 3_600_000) {
    const minutes = Math.floor(elapsed / 60_000);
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  }
  if (elapsed < 86_400_000) {
    const hours = Math.floor(elapsed / 3_600_000);
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }
  const days = Math.floor(elapsed / 86_400_000);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
const PLAYED_CLOCK_INTERVAL_MS = 15_000;
let playedClockNow = Date.now();
let playedClockScreenFocused = false;
let playedClockAppForeground = AppState.currentState === "active";
let playedClockTimer: ReturnType<typeof setInterval> | null = null;
const playedClockSubscribers = new Set<() => void>();
function refreshPlayedClock() {
  playedClockNow = Date.now();
  playedClockSubscribers.forEach((listener) => listener());
}
function updatePlayedClockTimer() {
  if (playedClockScreenFocused && playedClockAppForeground) {
    if (!playedClockTimer) {
      refreshPlayedClock();
      playedClockTimer = setInterval(refreshPlayedClock, PLAYED_CLOCK_INTERVAL_MS);
    }
  } else if (playedClockTimer) {
    clearInterval(playedClockTimer);
    playedClockTimer = null;
  }
}
function setPlayedClockScreenFocused(focused: boolean) {
  playedClockScreenFocused = focused;
  updatePlayedClockTimer();
}
function setPlayedClockAppForeground(foreground: boolean) {
  playedClockAppForeground = foreground;
  updatePlayedClockTimer();
}
function subscribePlayedClock(listener: () => void) {
  playedClockSubscribers.add(listener);
  return () => { playedClockSubscribers.delete(listener); };
}

const PlayedTimeLabel = memo(function PlayedTimeLabel({ timestamp, style, numberOfLines }: { timestamp: number; style?: React.ComponentProps<typeof Text>["style"]; numberOfLines?: number }) {
  const label = useSyncExternalStore(
    subscribePlayedClock,
    () => relativePlayed(timestamp, playedClockNow),
    () => relativePlayed(timestamp, playedClockNow),
  );
  return <Text numberOfLines={numberOfLines} style={style}>Played {label}</Text>;
});

const RelativeTimeText = memo(function RelativeTimeText({ timestamp }: { timestamp: number }) {
  const label = useSyncExternalStore(
    subscribePlayedClock,
    () => relativePlayed(timestamp, playedClockNow),
    () => relativePlayed(timestamp, playedClockNow),
  );
  return <Text>{label}</Text>;
});

function mergeFilenBackupPreferences(current: LibrarySettings, incoming: Record<string, unknown>): LibrarySettings {
  const valid: Partial<LibrarySettings> = {};
  if (typeof incoming.mode === "string") {
    const candidate = normalizeSettings({ ...current, mode: incoming.mode }).mode;
    if (candidate === incoming.mode) valid.mode = candidate;
  }
  if (typeof incoming.layout === "string") {
    const candidate = normalizeSettings({ ...current, layout: incoming.layout }).layout;
    if (candidate === incoming.layout) valid.layout = candidate;
  }
  if (typeof incoming.sort === "string") {
    const candidate = normalizeSettings({ ...current, sort: incoming.sort }).sort;
    if (candidate === incoming.sort) valid.sort = candidate;
  }
  if (typeof incoming.ascending === "boolean") valid.ascending = incoming.ascending;
  if (incoming.fields && typeof incoming.fields === "object" && !Array.isArray(incoming.fields)) {
    const incomingFields = incoming.fields as Record<string, unknown>;
    const fields = { ...current.fields };
    let changed = false;
    for (const key of Object.keys(current.fields)) {
      if (Object.prototype.hasOwnProperty.call(incomingFields, key) && typeof incomingFields[key] === "boolean") {
        fields[key as keyof typeof fields] = incomingFields[key] as boolean;
        changed = true;
      }
    }
    if (changed) valid.fields = fields;
  }
  if (typeof incoming.displayLengthOnThumbnail === "boolean") valid.displayLengthOnThumbnail = incoming.displayLengthOnThumbnail;
  if (typeof incoming.showHidden === "boolean") valid.showHidden = incoming.showHidden;
  if (typeof incoming.recognizeNomedia === "boolean") valid.recognizeNomedia = incoming.recognizeNomedia;
  if (typeof incoming.recycleBin === "boolean") valid.recycleBin = incoming.recycleBin;
  if (Array.isArray(incoming.extensions)) {
    const stringExtensions = incoming.extensions.filter((extension): extension is string => typeof extension === "string");
    const hasValidExtension = stringExtensions.some((extension) => /^[a-z0-9]{1,12}$/.test(extension.replace(/^\./, "").toLowerCase().trim()));
    if (incoming.extensions.length === 0 || hasValidExtension) {
      valid.extensions = normalizeSettings({ ...current, extensions: stringExtensions }).extensions;
    }
  }
  return normalizeSettings({ ...current, ...valid });
}

function formatFilenBackupSavedDate(savedAt: string): string {
  const date = new Date(savedAt);
  if (!Number.isFinite(date.getTime())) return "an unknown date";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

function MetadataLine({ items, separator, fallback, style }: { items: VideoMetadataLineItem[]; separator: string; fallback: string; style: React.ComponentProps<typeof Text>["style"] }) {
  return <Text numberOfLines={1} style={style}>{items.length ? items.map((item, index) => <Fragment key={index}>{index ? separator : null}{typeof item === "string" ? item : <PlayedTimeLabel timestamp={item.timestamp} />}</Fragment>) : fallback}</Text>;
}
function formatBytes(bytes: number): string {
  if (!bytes) return "Size n/a";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
function folderParentPath(folder: VideoFolder): string {
  const path = (folder.path ?? folder.videos.find((video) => video.folderPath)?.folderPath ?? "").replace(/\/+$/, "");
  if (!path) return "Location unavailable";
  const leaf = path.split("/").pop() ?? "";
  if (leaf.localeCompare(folder.title, undefined, { sensitivity: "base" }) === 0) {
    const parent = path.slice(0, path.lastIndexOf("/"));
    return parent || path;
  }
  return path;
}
function immediateSubfolderCount(folder: VideoFolder): number {
  const base = (folder.path ?? "").replace(/\/+$/, "");
  if (!base) return 0;
  const prefix = `${base}/`;
  const children = new Set<string>();
  for (const video of folder.videos) {
    const path = (video.folderPath ?? "").replace(/\/+$/, "");
    if (!path.startsWith(prefix)) continue;
    const child = path.slice(prefix.length).split("/")[0];
    if (child) children.add(child);
  }
  return children.size;
}
function mergeVideos(...groups: PlayerVideo[][]): PlayerVideo[] {
  return Array.from(new Map(groups.flat().map((video) => {
    const path = realVideoPath(video)?.replace(/\\/g, "/");
    return [path ?? video.id, video] as const;
  })).values());
}
function mergeFolders(...groups: VideoFolder[][]): VideoFolder[] {
  const merged = new Map<string, VideoFolder>();
  for (const folder of groups.flat()) {
    const current = merged.get(folder.id);
    merged.set(folder.id, current ? { ...folder, videos: mergeVideos(current.videos, folder.videos) } : folder);
  }
  return Array.from(merged.values());
}
function canonicalFolderKey(value?: string | null): string {
  if (!value?.trim()) return "device";
  const raw = value.trim();
  const safPath = safUriToRealPath(raw);
  if (safPath) return canonicalFolderKey(safPath);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return raw;
  const documentId = raw.match(/^(primary|[A-Za-z0-9._-]+):\/?(.*)$/i);
  if (documentId) {
    const root = documentId[1].toLowerCase() === "primary" ? "/storage/emulated/0" : `/storage/${documentId[1]}`;
    return canonicalFolderKey(documentId[2] ? `${root}/${documentId[2]}` : root);
  }
  const normalized = raw.replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized.startsWith("/")
    ? normalized.replace(/\/{2,}/g, "/").replace(/^\/storage\/self\/primary(?=\/|$)/i, "/storage/emulated/0")
    : normalized;
}
function videoFolderKey(video: PlayerVideo): string {
  return canonicalFolderKey(video.folderPath || video.albumId);
}
function libraryVideoIdentity(video: PlayerVideo): string {
  const path = realVideoPath(video);
  return path ? `path:${canonicalFolderKey(path)}` : `id:${video.id}`;
}
function folderEntryKey(folder: VideoFolder): string {
  return canonicalFolderKey(folder.path || folder.videos.find((video) => video.folderPath)?.folderPath || folder.id);
}
function nativePathForVideo(video: PlayerVideo): string | undefined {
  const path = realVideoPath(video);
  return path && path.startsWith("/") && video.uri.startsWith("file://") && video.folderPath
    ? canonicalFolderKey(path)
    : undefined;
}
function storageVolumeRootForPath(path: string, roots: readonly string[]): string | undefined {
  const canonicalPath = canonicalFolderKey(path);
  return roots.map(canonicalFolderKey)
    .filter((root) => canonicalPath === root || canonicalPath.startsWith(`${root.replace(/\/$/, "")}/`))
    .sort((first, second) => second.length - first.length)[0];
}
function folderListTitleColor(folder: VideoFolder, counts: ReadonlyMap<string, FolderVideoFinishCount>, includeSubtree: boolean, highlighted: boolean): string {
  if (highlighted) return C.blue;
  const count = counts.get(folderEntryKey(folder));
  const total = includeSubtree ? count?.subtreeTotal ?? 0 : count?.directTotal ?? 0;
  const finished = includeSubtree ? count?.subtreeFinished ?? 0 : count?.directFinished ?? 0;
  return total > 0 && finished === total ? C.secondary : C.text;
}
function normalizeFolders(folders: VideoFolder[]): VideoFolder[] {
  const normalized = new Map<string, VideoFolder>();
  for (const folder of folders) {
    const videos = folder.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined }));
    const id = folderEntryKey({ ...folder, videos });
    const next = { ...folder, id, path: folder.path ? canonicalFolderKey(folder.path) : folder.path, videos };
    const existing = normalized.get(id);
    normalized.set(id, existing ? { ...next, videos: mergeVideos(existing.videos, next.videos) } : next);
  }
  return Array.from(normalized.values());
}
function combinePendingScan(existing: { requestPermission: boolean; message: string } | null, requestPermission: boolean, message: string) {
  return {
    requestPermission: requestPermission || (existing?.requestPermission ?? false),
    message: existing ? `${existing.message} ${message}` : message,
  };
}

function IconButton({ name, label, onPress }: { name: React.ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} delayLongPress={420} onLongPress={() => Alert.alert(label)} style={styles.iconButton}><Ionicons name={name} size={21} color={C.text} /></Pressable>;
}
function ToggleRow({ label, detail, value, onPress }: { label: string; detail?: string; value: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} style={styles.toggleRow}><View style={{ flex: 1, paddingRight: 12 }}><Text style={[styles.rowTitle, styles.advancedLabel]}>{label}</Text>{detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}</View><View style={[styles.switch, value && styles.switchOn]}><View style={[styles.knob, value && styles.knobOn]} /></View></Pressable>;
}
function EmptyResults({ title, detail, action, onAction }: { title: string; detail: string; action?: string; onAction?: () => void }) {
  return <View style={styles.noResults}><Ionicons name="film-outline" size={29} color={C.tertiary} /><Text style={styles.noResultsTitle}>{title}</Text><Text style={styles.noResultsCopy}>{detail}</Text>{action && onAction ? <Pressable style={styles.refreshButton} onPress={onAction}><Text style={styles.refreshText}>{action}</Text></Pressable> : null}</View>;
}

const folderListStyles = StyleSheet.create({
  card: { minHeight: 65, flexDirection: "row", alignItems: "center", paddingVertical: 6, gap: 17 },
  icon: { width: 65, height: 49, alignItems: "center", justifyContent: "center", position: "relative" },
  countBadge: { position: "absolute", right: -10, top: -3, minWidth: 20, minHeight: 20, paddingHorizontal: 2, borderRadius: 10, backgroundColor: C.red, alignItems: "center", justifyContent: "center" },
  countText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  info: { flex: 1, minWidth: 0, justifyContent: "center" },
  title: { color: C.text, fontSize: 15, lineHeight: 20, fontWeight: "400" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 0 },
  countLabel: { color: "#C8C8CC", fontSize: 12, lineHeight: 18, flexShrink: 1 },
  sizeChip: { overflow: "hidden", color: "#C8C8CC", fontSize: 11, lineHeight: 12, backgroundColor: C.chip, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 3 },
  path: { color: C.secondary, fontSize: 11, lineHeight: 16, marginTop: 0 },
});
const videoListStyles = StyleSheet.create({
  sectionHeader: { color: C.blue, fontSize: 13, fontWeight: "400", letterSpacing: 0, marginHorizontal: 0, marginTop: 8, marginBottom: 8 },
  regularFont: { fontFamily: "Lexend_400Regular", fontWeight: "normal" },
  mediumFont: { fontFamily: "Lexend_500Medium", fontWeight: "normal" },
  row: { minHeight: 70, flexDirection: "row", alignItems: "center", paddingVertical: 6, gap: 8 },
  main: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 11 },
  thumbnail: { width: 100, height: 58, backgroundColor: tint("#1C1C1E"), borderRadius: 6, alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden" },
  durationBadge: { position: "absolute", right: 6, bottom: 6, backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 4, paddingVertical: 1, borderRadius: 3 },
  durationText: { color: "#fff", fontSize: 11, fontWeight: "600" },
  textBlock: { flex: 1, minWidth: 0, justifyContent: "center" },
  title: { color: C.text, fontSize: 15, lineHeight: 20, fontWeight: "400" },
  played: { color: "#E6E6E6", fontSize: 12, lineHeight: 18, marginTop: 0 },
  playedFinished: { color: C.secondary, fontSize: 12, lineHeight: 18, marginTop: 0 },
  playedLexend: { color: "#E6E6E6", fontSize: 12, marginTop: 0, fontFamily: "Lexend_400Regular", fontWeight: "normal" },
  playedFinishedLexend: { color: C.secondary, fontSize: 12, marginTop: 0, fontFamily: "Lexend_400Regular", fontWeight: "normal" },
  chipsScroll: { minHeight: 14, flexGrow: 0, marginTop: 3 },
  chipsContent: { flexDirection: "row", alignItems: "center", gap: 6 },
  chip: { color: "#D0D0D0", fontSize: 11, lineHeight: 12, backgroundColor: "#4A4A4C", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 3, flexShrink: 0 },
  chipLexend: { fontFamily: "Lexend_400Regular", fontWeight: "normal" },
  kebab: { width: 44, height: 44, marginRight: -12, alignItems: "center", justifyContent: "center" },
});

function FolderCard({ folder, layout, lexendLoaded, lastPlayed, titleColor, listTitleColor, unplayed, onPress }: { folder: VideoFolder; layout: LibraryLayout; lexendLoaded: boolean; lastPlayed: boolean; titleColor?: string; listTitleColor?: string; unplayed: number; onPress: () => void }) {
  const nestedFolders = immediateSubfolderCount(folder);
  const totalBytes = folder.videos.reduce((total, video) => total + (video.fileSize ?? 0), 0);
  const fontScale = PixelRatio.getFontScale();
  if (layout === "grid") return <Pressable onPress={onPress} style={[styles.folderCard, styles.folderGridCard]}>
    <View style={styles.folderGlyph}><Ionicons name="folder" size={49} color={C.folder} />{unplayed ? <View style={styles.folderCountBadge}><Text style={styles.folderCountText}>{unplayed}</Text></View> : null}</View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={[styles.folderTitle, lastPlayed && styles.lastPlayed, titleColor ? { color: titleColor } : null]}>{folder.title}</Text>
      <View style={styles.folderMetaRow}><Text style={styles.folderCountLabel}>{nestedFolders ? `${nestedFolders} ${nestedFolders === 1 ? "folder" : "folders"}` : `${folder.videos.length} ${folder.videos.length === 1 ? "video" : "videos"}`}</Text><Text style={styles.folderSizeChip}>{formatBytes(totalBytes)}</Text></View>
      <Text numberOfLines={1} style={styles.folderPath}>{folderParentPath(folder)}</Text>
    </View>
    <Ionicons name="chevron-forward" size={18} color={C.tertiary} />
  </Pressable>;
  return <Pressable onPress={onPress} style={folderListStyles.card}>
    <View style={folderListStyles.icon}>
      <FolderShape />
      {unplayed ? <View style={folderListStyles.countBadge}><Text style={[folderListStyles.countText, lexendLoaded ? videoListStyles.mediumFont : null, { fontSize: 11, lineHeight: 14 * fontScale }]}>{unplayed}</Text></View> : null}
    </View>
    <View style={folderListStyles.info}>
      <Text numberOfLines={1} style={[folderListStyles.title, { lineHeight: 20 * fontScale }, lastPlayed ? { color: C.blue } : null, titleColor ? { color: titleColor } : null, listTitleColor ? { color: listTitleColor } : null, lexendLoaded ? videoListStyles.regularFont : null]}>{folder.title}</Text>
      <View style={folderListStyles.metaRow}>
        <Text numberOfLines={1} style={[folderListStyles.countLabel, { lineHeight: 18 * fontScale }, lexendLoaded ? videoListStyles.regularFont : null]}>{nestedFolders ? `${nestedFolders} ${nestedFolders === 1 ? "folder" : "folders"}` : `${folder.videos.length} ${folder.videos.length === 1 ? "video" : "videos"}`}</Text>
        <Text style={[folderListStyles.sizeChip, lexendLoaded ? videoListStyles.regularFont : null, { lineHeight: 12 * fontScale }]}>{formatBytes(totalBytes)}</Text>
      </View>
      <Text numberOfLines={1} style={[folderListStyles.path, { lineHeight: 16 * fontScale }, lexendLoaded ? videoListStyles.regularFont : null]}>{folderParentPath(folder)}</Text>
    </View>
  </Pressable>;
}

function VideoCard({ video, layout, settings, lexendLoaded, lastPlayed, titleColor, isNew, playedAt, progress, mark, selected, onPress, onLongPress, onMetadata }: {
  video: PlayerVideo; layout: LibraryLayout; settings: LibrarySettings; lexendLoaded: boolean; lastPlayed: boolean; titleColor?: string; isNew: boolean; playedAt?: number; progress?: number; mark?: MarkState; selected: boolean; onPress: () => void; onLongPress: () => void; onMetadata: (videoId: string, metadata: VideoMetadata) => void;
}) {
  const [thumb, setThumb] = useState<string | null>(video.thumbnailUri ?? null);
  const thumbnailRetryAttempted = useRef(false);
  const thumbnailRequest = useRef(0);
  const fontScale = PixelRatio.getFontScale();
  const directPath = video.id.startsWith("/storage/") ? video.id : null;
  useEffect(() => {
    let active = true;
    const requestId = ++thumbnailRequest.current;
    thumbnailRetryAttempted.current = false;
    if (isExternalVideo(video)) return () => { active = false; };
    if (directPath) {
      void getVideoMetadata(directPath, video.fileSize ?? 0, video.modificationTime ?? 0).then((metadata) => {
        if (!active) return;
        if (metadata.thumbnailUri) setThumb(metadata.thumbnailUri);
        onMetadata(video.id, metadata);
      }).catch(() => {});
    } else {
      void VideoThumbnails.getThumbnailAsync(video.uri, { time: 700 }).then((result) => { if (active) setThumb(result.uri); }).catch(() => {});
    }
    return () => { active = false; if (thumbnailRequest.current === requestId) thumbnailRequest.current += 1; };
  }, [directPath, onMetadata, video, video.fileSize, video.id, video.modificationTime, video.uri]);
  const handleThumbnailError = () => {
    if (isExternalVideo(video)) return;
    setThumb(null);
    if (thumbnailRetryAttempted.current) return;
    thumbnailRetryAttempted.current = true;
    const requestId = thumbnailRequest.current;
    if (directPath) {
      void refreshVideoMetadataAfterThumbnailError(directPath, video.fileSize ?? 0, video.modificationTime ?? 0, thumb ?? undefined).then((metadata) => {
        if (requestId !== thumbnailRequest.current) return;
        if (metadata.thumbnailUri) setThumb(metadata.thumbnailUri);
        onMetadata(video.id, metadata);
      }).catch(() => {});
    } else {
      void VideoThumbnails.getThumbnailAsync(video.uri, { time: 700 }).then((result) => {
        if (requestId === thumbnailRequest.current) setThumb(result.uri);
      }).catch(() => {});
    }
  };
  const ext = extensionOf(video.filename).toUpperCase() || "VIDEO";
  const metadata: VideoMetadataLineItem[] = [
    settings.fields.length ? formatDuration(video.duration) : null,
    settings.fields.extension ? ext : null,
    settings.fields.resolution && video.width && video.height ? `${video.width} × ${video.height}` : null,
    settings.fields.playTime && playedAt ? { kind: "playedTime", timestamp: playedAt } : null,
    settings.fields.frameRate ? video.frameRate ? `${video.frameRate.toFixed(2)} fps` : "— fps" : null,
    settings.fields.size ? video.fileSize != null ? `${(video.fileSize / 1048576).toFixed(1)} MB` : "— MB" : null,
    settings.fields.date ? new Date(video.creationTime).toLocaleDateString() : null,
    settings.fields.path ? video.folderPath ?? video.uri : null,
  ].filter((value): value is VideoMetadataLineItem => value !== null);
  const rowChips: VideoListChip[] = layout === "list" ? [
    settings.fields.resolution && video.width && video.height ? { key: "resolution", label: formatVideoResolution(video.width, video.height) } : null,
    settings.fields.size ? { key: "size", label: video.fileSize != null ? formatBytes(video.fileSize) : "— MB" } : null,
    settings.fields.length && (!settings.displayLengthOnThumbnail || !settings.fields.thumbnail) ? { key: "length", label: formatPlayerTime(video.duration) } : null,
    settings.fields.extension ? { key: "extension", label: ext } : null,
    settings.fields.frameRate ? { key: "frameRate", label: video.frameRate ? `${video.frameRate.toFixed(2)} fps` : "— fps" } : null,
    settings.fields.date ? { key: "date", label: new Date(video.creationTime).toLocaleDateString() } : null,
  ].filter((chip): chip is VideoListChip => chip !== null) : [];
  const finishedTitle = titleColor === C.secondary;
  const playedLabelStyle = useMemo(() => [
    lexendLoaded
      ? finishedTitle ? videoListStyles.playedFinishedLexend : videoListStyles.playedLexend
      : finishedTitle ? videoListStyles.playedFinished : videoListStyles.played,
    { lineHeight: 18 * fontScale },
  ], [finishedTitle, fontScale, lexendLoaded]);
  return layout === "grid" ? <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={380} style={[styles.gridVideo, selected && styles.selectedItem]}>
    <View style={styles.gridThumb}>{thumb ? <Image source={{ uri: thumb }} style={styles.thumbImage} onError={handleThumbnailError} /> : <Ionicons name="film-outline" size={34} color="#75849A" />}{settings.displayLengthOnThumbnail && settings.fields.length ? <View style={styles.durationBadge}><Text style={styles.durationText}>{formatDuration(video.duration)}</Text></View> : null}{isNew ? <View style={styles.newBadge}><Text style={styles.newBadgeTextLarge}>NEW</Text></View> : null}{mark === "finished" ? <View style={styles.finishedBadge}><Text style={styles.newBadgeText}>FINISHED</Text></View> : null}{lastPlayed ? <View style={styles.lastDot} /> : null}{progress && video.duration > 0 && progress < video.duration ? <View style={styles.progressTrack}><View style={[styles.progressValue, { width: `${Math.max(0, Math.min(100, progress / video.duration * 100))}%` }]} /></View> : null}</View>
    <Text numberOfLines={2} style={[styles.gridTitle, lastPlayed && styles.lastPlayed, titleColor ? { color: titleColor } : null]}>{displayName(video.filename)}</Text>
    <MetadataLine items={metadata.filter((value) => value !== formatDuration(video.duration)).slice(0, 2)} separator=" · " fallback="Local video" style={styles.gridMeta} />
  </Pressable> : <View style={[videoListStyles.row, selected && styles.selectedItem]}>
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={380} style={videoListStyles.main}>
      {settings.fields.thumbnail ? <View style={videoListStyles.thumbnail}>{thumb ? <Image source={{ uri: thumb }} style={styles.thumbImage} onError={handleThumbnailError} /> : <Ionicons name="play" size={19} color={C.blue} />}{isNew ? <View style={styles.newBadge}><Text style={[styles.newBadgeTextLarge, lexendLoaded ? videoListStyles.mediumFont : null]}>NEW</Text></View> : null}{settings.displayLengthOnThumbnail && settings.fields.length ? <View style={videoListStyles.durationBadge}><Text style={[videoListStyles.durationText, lexendLoaded ? videoListStyles.mediumFont : null]}>{formatPlayerTime(video.duration)}</Text></View> : null}</View> : null}
      <View style={videoListStyles.textBlock}>
        <Text numberOfLines={1} style={[videoListStyles.title, { fontSize: 15, lineHeight: 20 * fontScale }, lastPlayed && styles.lastPlayed, titleColor ? { color: titleColor } : null, lexendLoaded ? videoListStyles.regularFont : null]}>{displayName(video.filename)}</Text>
        {settings.fields.playTime && playedAt ? <PlayedTimeLabel timestamp={playedAt} numberOfLines={1} style={playedLabelStyle} /> : null}
        {rowChips.length ? <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} style={videoListStyles.chipsScroll} contentContainerStyle={videoListStyles.chipsContent}>{rowChips.map((chip) => <Text key={chip.key} numberOfLines={1} style={[folderListStyles.sizeChip, videoListStyles.chip, lexendLoaded && (chip.key === "resolution" || chip.key === "size") ? videoListStyles.chipLexend : null, { lineHeight: 12 * fontScale }]}>{chip.label}</Text>)}</ScrollView> : null}
      </View>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Select video" accessibilityState={{ selected }} onPress={onLongPress} style={videoListStyles.kebab}><MCI name="dots-vertical" size={24} color={C.secondary} /></Pressable>
  </View>;
}

function PlayerModal({
  video,
  playlist,
  onClose,
  onSelect,
  onProgress,
  resumeAt,
  onPlaybackStarted,
  onTapDiagnostic,
  onSave,
  onDownload,
  onPiPSignal,
  portraitTopInset,
  isInPictureInPicture,
  playerLoop: loop,
  setPlayerLoop: setLoop,
  playerShuffle: shuffle,
  setPlayerShuffle: setShuffle,
}: {
  video: PlayerVideo;
  playlist: PlayerVideo[];
  onClose: () => void;
  onSelect: (next: PlayerVideo) => void;
  onProgress: (item: PlayerVideo, seconds: number, duration: number, force?: boolean) => void;
  resumeAt: number;
  onPlaybackStarted: (video: PlayerVideo) => void;
  onTapDiagnostic: (value: PlayerTapDiagnostic) => void;
  onSave: (video: PlayerVideo, duration: number) => void;
  onDownload: (video: PlayerVideo) => void;
  onPiPSignal: (source: PiPSignalSource, active: boolean) => void;
  portraitTopInset: number;
  isInPictureInPicture: boolean;
  playerLoop: number;
  setPlayerLoop: React.Dispatch<React.SetStateAction<number>>;
  playerShuffle: boolean;
  setPlayerShuffle: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const externalVideo = isExternalVideo(video);
  const sourceUri = video.uri.startsWith("/") ? `file://${video.uri.split("/").map((part) => encodeURIComponent(part)).join("/")}` : video.uri;
  const streamSource = streamSources.get(video.id);
  const player = useVideoPlayer({ uri: sourceUri, contentType: streamSource?.contentType ?? streamContentType(sourceUri), ...(streamSource?.headers ? { headers: streamSource.headers } : {}) }, (instance) => {
    instance.timeUpdateEventInterval = 1;
    instance.keepScreenOnWhilePlaying = true;
    instance.preservesPitch = true;
    if (resumeAt > 0 && (!video.duration || resumeAt < video.duration - 2)) setPlayerTime(instance, resumeAt);
    instance.play();
  });
  const [seconds, setSeconds] = useState(0);
  const [duration, setDuration] = useState(video.duration || 0);
  const streaming = isStreamVideo(video);
  const [buffering, setBuffering] = useState(streaming);
  const [bufferedSeconds, setBufferedSeconds] = useState(0);
  useEffect(() => {
    if (!streaming) return;
    const timer = setInterval(() => {
      setBuffering(player.status === "loading");
      setBufferedSeconds(Math.max(0, player.bufferedPosition || 0));
    }, 300);
    return () => clearInterval(timer);
  }, [player, streaming]);
  const bufferedPercent = duration > 0 && Number.isFinite(duration) ? Math.min(100, (bufferedSeconds / duration) * 100) : 0;
  const lastProgressBoundaryRef = useRef<number | null>(null);
  const windowDimensions = useWindowDimensions();
  const [orientationReady, setOrientationReady] = useState(() => externalVideo || video.width > 0 && video.height > 0 && pendingVideoOrientationCount === 0 && (video.width > video.height) === (windowDimensions.width > windowDimensions.height));
  const [playing, setPlaying] = useState(true);
  const [pipPlaybackActive, setPipPlaybackActive] = useState(false);
  const pipVisualMode = Platform.OS === "android" && isInPictureInPicture;
  const isLandscape = windowDimensions.width > windowDimensions.height;
  const pipVisualModeRef = useRef(pipVisualMode);
  const previousVideoIdRef = useRef(video.id);
  const supportsAndroidPiP = Platform.OS === "android" && Number(Platform.Version) >= 26;
  const usesLegacyAndroidPiP = supportsAndroidPiP && Number(Platform.Version) < 31;
  const [controls, setControls] = useState(true);
  const controlsRef = useRef(true);
  const [speed, setSpeed] = useState(playerPrefs.speed);
  const [quickSpeedIndex, setQuickSpeedIndex] = useState(QUICK_SPEED_START_INDEX);
  const [quickSpeedPillMode, setQuickSpeedPillMode] = useState<QuickSpeedPillMode>(null);
  const [screenshotFeedback, setScreenshotFeedback] = useState<"saved" | "failed" | null>(null);
  const screenshotLastTapAt = useRef(0);
  const screenshotFeedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenshotMounted = useRef(true);
  const pipExitPauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pipOrientationLock = useRef<{ videoId: string; lock: ScreenOrientation.OrientationLock } | null>(null);
  const pipOrientationLockPromise = useRef<Promise<ScreenOrientation.OrientationLock | null> | null>(null);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [abOpen, setAbOpen] = useState(false);
  const [pointA, setPointA] = useState<number | null>(null);
  const [pointB, setPointB] = useState<number | null>(null);
  const [fit, setFit] = useState<ZoomMode>(playerPrefs.fit);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [, forceZoomRender] = useReducer((revision: number) => revision + 1, 0);
  const [zoomLabel, setZoomLabel] = useState({ visible: false, percent: 100 });
  const [longPressTip, setLongPressTip] = useState("");
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressReleaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTipLabelRef = useRef("");
  const longPressTipReleasedRef = useRef(false);
  const longPressTipAutoHideElapsedRef = useRef(false);
  const longPressTipReleaseElapsedRef = useRef(false);
  const actionButtonRefs = useRef<Record<string, React.ElementRef<typeof Pressable> | null>>({});
  const [longPressTipPosition, setLongPressTipPosition] = useState<{ left: number; top: number } | null>(null);
  const [longPressTipWidth, setLongPressTipWidth] = useState<number | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTap = useRef<SideTap | null>(null);
  const seekSequence = useRef<SideSeekSequence | null>(null);
  const seekSequenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [controlsAnim] = useState(() => new Animated.Value(1));
  const safeInsets = useSafeAreaInsets();
  const playerViewportRef = useRef<React.ElementRef<typeof View> | null>(null);
  const initialLandscapeRef = useRef(windowDimensions.width > windowDimensions.height);
  const manualOrientationVideoIdRef = useRef<string | null>(null);
  const [seeking, setSeeking] = useState(false);
  const [hint, setHint] = useState("");
  const videoView = useRef<VideoView>(null);
  const [viewportWidth, setViewportWidth] = useState(1);
  const [viewportHeight, setViewportHeight] = useState(1);
  const pipDimensions = useRef({ width: video.width, height: video.height });
  const zoomController = useMemo(() => new PlayerZoomController(
    (mode) => { setFit(mode); forceZoomRender(); },
    (visible, percent) => setZoomLabel({ visible, percent }),
  ), []);
  const zoomButtonLongPress = useRef(false);
  const landscapeSideInset = isLandscape ? Math.max(safeInsets.left, safeInsets.right) : 0;
  const playerLeftInset = Math.max(8, (isLandscape ? landscapeSideInset : safeInsets.left) + 8);
  const playerRightInset = Math.max(8, (isLandscape ? landscapeSideInset : safeInsets.right) + 8);
  const bottomLeftInset = Math.max(12, (isLandscape ? landscapeSideInset : safeInsets.left) + 12);
  const bottomRightInset = Math.max(12, (isLandscape ? landscapeSideInset : safeInsets.right) + 12);
  const playerViewportTopInset = pipVisualMode ? 0 : isLandscape ? 0 : portraitTopInset;
  const topActionDiameter = Math.max(36, Math.min(44, (viewportWidth - playerLeftInset - playerRightInset - 58) / 6));
  const topActionIconSize = Math.round(topActionDiameter * (24 / 44));
  const topActionTextSize = Math.round(topActionDiameter * (18 / 44));
  const transportButtonSize = Math.max(16, Math.min(32, (viewportWidth - 84 - Math.max(0, bottomLeftInset - 12) - Math.max(0, bottomRightInset - 12)) / 7));
  const transportIconSize = Math.max(14, Math.min(26, Math.round(transportButtonSize - 2)));
  const [locked, setLocked] = useState(false);
  const [unlockVisible, setUnlockVisible] = useState(false);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const originalBrightness = useRef(0.5);
  const gestureStart = useRef<{ x: number; y: number; volume: number; brightness: number; seconds: number; mode?: "seek" | "brightness" | "volume" } | null>(null);
  const tapProbe = useRef<{ x: number; controlsBefore: boolean; handled: boolean } | null>(null);
  const multiTouchGesture = useRef(false);
  const [gestureHint, setGestureHint] = useState("");
  const [seekReadout, setSeekReadout] = useState<SeekReadout | null>(null);
  const [levelIndicator, setLevelIndicator] = useState<LevelIndicator | null>(null);
  const [sideSeekIndicator, setSideSeekIndicator] = useState<SideSeekIndicator | null>(null);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const quickSpeedController = useMemo(() => new QuickSpeedController(player, onTapDiagnostic, setQuickSpeedIndex, setQuickSpeedPillMode), [onTapDiagnostic, player]);
  useLayoutEffect(() => { quickSpeedController.setLocked(locked); }, [locked, quickSpeedController]);
  useEffect(() => () => quickSpeedController.stop(), [quickSpeedController, video.id]);
  useEffect(() => () => zoomController.dispose(), [zoomController]);
  useEffect(() => {
    screenshotMounted.current = true;
    return () => {
      screenshotMounted.current = false;
      if (screenshotFeedbackTimer.current) clearTimeout(screenshotFeedbackTimer.current);
      screenshotFeedbackTimer.current = null;
      if (pipExitPauseTimer.current) clearTimeout(pipExitPauseTimer.current);
      pipExitPauseTimer.current = null;
      configureLegacyPictureInPicture(false, pipDimensions.current.width, pipDimensions.current.height);
    };
  }, []);

  useEffect(() => {
    const width = pipDimensions.current.width > 0 ? pipDimensions.current.width : viewportWidth;
    const height = pipDimensions.current.height > 0 ? pipDimensions.current.height : viewportHeight;
    configureLegacyPictureInPicture(usesLegacyAndroidPiP && pipPlaybackActive, width, height);
    return () => configureLegacyPictureInPicture(false, width, height);
  }, [pipPlaybackActive, player, usesLegacyAndroidPiP, video.height, video.id, video.width, viewportHeight, viewportWidth]);

  const captureScreenshot = useCallback(async () => {
    const now = Date.now();
    if (now - screenshotLastTapAt.current < 500) return;
    screenshotLastTapAt.current = now;
    if (screenshotFeedbackTimer.current) clearTimeout(screenshotFeedbackTimer.current);
    screenshotFeedbackTimer.current = null;
    setScreenshotFeedback(null);
    let saved = false;
    try {
      const result = await captureVideoFrame(sourceUri, Math.max(0, Math.round((player.currentTime || 0) * 1000)), screenshotBaseName(video.filename));
      saved = result.success;
    } catch { saved = false; }
    if (!screenshotMounted.current) return;
    setScreenshotFeedback(saved ? "saved" : "failed");
    screenshotFeedbackTimer.current = setTimeout(() => {
      screenshotFeedbackTimer.current = null;
      if (screenshotMounted.current) setScreenshotFeedback(null);
    }, 2000);
  }, [player, sourceUri, video.filename]);

  const handlePictureInPictureStart = useCallback(() => {
    onPiPSignal("videoView", true);
  }, [onPiPSignal]);
  const handlePictureInPictureStop = useCallback(() => {
    onPiPSignal("videoView", false);
  }, [onPiPSignal]);
  const enterPictureInPictureMode = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
    if (tapTimer.current) clearTimeout(tapTimer.current);
    if (seekSequenceTimer.current) clearTimeout(seekSequenceTimer.current);
    if (seekHintTimer.current) clearTimeout(seekHintTimer.current);
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    if (longPressReleaseTimer.current) clearTimeout(longPressReleaseTimer.current);
    hideTimer.current = null;
    unlockTimer.current = null;
    tapTimer.current = null;
    seekSequenceTimer.current = null;
    seekHintTimer.current = null;
    longPressTimer.current = null;
    longPressReleaseTimer.current = null;
    pendingTap.current = null;
    seekSequence.current = null;
    gestureStart.current = null;
    tapProbe.current = null;
    zoomController.cancelActiveGestures();
    setHint("");
    setGestureHint("");
    setLevelIndicator(null);
    setSideSeekIndicator(null);
    setLongPressTip("");
    setLongPressTipWidth(null);
    setLongPressTipPosition(null);
    longPressTipLabelRef.current = "";
    quickSpeedController.stop();
    pipOrientationLockPromise.current = ScreenOrientation.getOrientationLockAsync().then((lock) => {
      pipOrientationLock.current = { videoId: video.id, lock };
      return ScreenOrientation.unlockAsync().then(() => lock);
    }).catch(() => ScreenOrientation.unlockAsync().then(() => null).catch(() => null));
  }, [quickSpeedController, video.id, zoomController]);
  const leavePictureInPictureMode = useCallback(() => {
    zoomController.setLayout(viewportWidth, viewportHeight, video.width, video.height, PixelRatio.get());
    const restoreOrientation = (lock: ScreenOrientation.OrientationLock | null) => {
      const saved = pipOrientationLock.current;
      pipOrientationLock.current = null;
      pipOrientationLockPromise.current = null;
      if (saved && saved.videoId === video.id && lock !== null) return ScreenOrientation.lockAsync(lock);
      const width = video.width > 0 ? video.width : pipDimensions.current.width;
      const height = video.height > 0 ? video.height : pipDimensions.current.height;
      if (width > 0 && height > 0) return ensureVideoOrientation(width > height, initialLandscapeRef.current, () => true);
      return Promise.resolve();
    };
    const pendingOrientationLock = pipOrientationLockPromise.current;
    if (pendingOrientationLock) void pendingOrientationLock.then(restoreOrientation).catch(() => {});
    else void restoreOrientation(null).catch(() => {});
    if (controlsRef.current) hideTimer.current = setTimeout(() => {
      controlsRef.current = false;
      setControls(false);
      setLongPressTip("");
      setLongPressTipWidth(null);
      setLongPressTipPosition(null);
      longPressTipLabelRef.current = "";
      hideTimer.current = null;
    }, 3500);
    if (unlockVisible) unlockTimer.current = setTimeout(() => { setUnlockVisible(false); unlockTimer.current = null; }, 2000);
    if (pipExitPauseTimer.current) clearTimeout(pipExitPauseTimer.current);
    pipExitPauseTimer.current = setTimeout(() => {
      pipExitPauseTimer.current = null;
      if (AppState.currentState !== "active" && player.playing) {
        quickSpeedController.stop();
        player.pause();
        setPlaying(false);
      }
    }, 1200);
  }, [initialLandscapeRef, player, quickSpeedController, unlockVisible, video.height, video.id, video.width, viewportHeight, viewportWidth, zoomController]);
  useEffect(() => {
    const nextPipState = Platform.OS === "android" && isInPictureInPicture;
    if (pipVisualModeRef.current === nextPipState) return;
    const transitionTimer = setTimeout(() => {
      pipVisualModeRef.current = nextPipState;
      if (nextPipState) enterPictureInPictureMode();
      else leavePictureInPictureMode();
    }, 0);
    return () => clearTimeout(transitionTimer);
  }, [enterPictureInPictureMode, isInPictureInPicture, leavePictureInPictureMode]);

  const ordered = useMemo(() => playlist.length ? playlist : [video], [playlist, video]);
  useEffect(() => {
    const statusSubscription = player.addListener("statusChange", (event) => {
      if (event.status === "error") setPlayerError(event.error?.message ?? "The player reported an unspecified playback error.");
      else if (event.status === "readyToPlay") setPlayerError(null);
    });
    const playingSubscription = player.addListener("playingChange", (event) => {
      setPlaying(event.isPlaying);
      setPipPlaybackActive(event.isPlaying);
      if (event.isPlaying && !externalVideo) onPlaybackStarted(video);
      else quickSpeedController.stop();
    });
    const initialPlaybackSync = setTimeout(() => setPipPlaybackActive(player.playing), 0);
    return () => { clearTimeout(initialPlaybackSync); statusSubscription.remove(); playingSubscription.remove(); };
  }, [externalVideo, onPlaybackStarted, player, quickSpeedController, video]);
  useEffect(() => {
    // The player keeps its own brightness; leaving it hands control back to the system.
    const saved = playerPrefs.brightness;
    if (saved !== null) {
      originalBrightness.current = saved;
      void Brightness.setBrightnessAsync(saved).catch(() => {});
    } else {
      void Brightness.getBrightnessAsync().then((value) => { originalBrightness.current = value; }).catch(() => {});
    }
    return () => { void Brightness.restoreSystemBrightnessAsync().catch(() => {}); if (unlockTimer.current) clearTimeout(unlockTimer.current); };
  }, [video.id, video.width, video.height]);
  useEffect(() => {
    const orientationVideo = video;
    const initialLandscape = initialLandscapeRef.current;
    let active = true;
    let dimensionsResolved = false;
    let nativeReadPending = false;
    let fallbackTrackSize: { width: number; height: number } | null = null;
    const applyDimensions = (width: number, height: number) => {
      if (!active || dimensionsResolved || width <= 0 || height <= 0) return;
      dimensionsResolved = true;
      pipDimensions.current = { width, height };
      configureLegacyPictureInPicture(usesLegacyAndroidPiP && player.playing, width, height);
      if (pipVisualModeRef.current) {
        setOrientationReady(true);
        return;
      }
      if (manualOrientationVideoIdRef.current === orientationVideo.id) {
        setOrientationReady(true);
        return;
      }
      const targetLandscape = width > height;
      if (targetLandscape !== initialLandscape) setOrientationReady(false);
      void ensureVideoOrientation(targetLandscape, initialLandscape, () => active && manualOrientationVideoIdRef.current !== orientationVideo.id).then(() => {
        if (active) setOrientationReady(true);
      }).catch(() => {
        if (active) setHint("Could not apply this video's orientation");
      });
    };
    const acceptTrackSize = (size?: { width: number; height: number } | null) => {
      if (!size || size.width <= 0 || size.height <= 0) return;
      if (nativeReadPending) fallbackTrackSize = size;
      else applyDimensions(size.width, size.height);
    };
    const sourceSubscription = player.addListener("sourceLoad", (event) => {
      acceptTrackSize(event.availableVideoTracks.find((track) => track.size.width > 0 && track.size.height > 0)?.size);
    });
    if (orientationVideo.width > 0 && orientationVideo.height > 0) {
      applyDimensions(orientationVideo.width, orientationVideo.height);
    } else {
      const path = realVideoPath(orientationVideo);
      if (!externalVideo && path?.startsWith("/")) {
        nativeReadPending = true;
        void getVideoMetadata(path, orientationVideo.fileSize ?? 0, orientationVideo.modificationTime ?? 0).then((metadata) => {
          nativeReadPending = false;
          if (metadata.width > 0 && metadata.height > 0) applyDimensions(metadata.width, metadata.height);
          else if (fallbackTrackSize) applyDimensions(fallbackTrackSize.width, fallbackTrackSize.height);
          else acceptTrackSize(player.availableVideoTracks.find((track) => track.size.width > 0 && track.size.height > 0)?.size);
        }).catch(() => {
          nativeReadPending = false;
          if (fallbackTrackSize) applyDimensions(fallbackTrackSize.width, fallbackTrackSize.height);
          else acceptTrackSize(player.availableVideoTracks.find((track) => track.size.width > 0 && track.size.height > 0)?.size);
        });
      } else {
        acceptTrackSize(player.availableVideoTracks.find((track) => track.size.width > 0 && track.size.height > 0)?.size);
      }
    }
    return () => {
      active = false;
      if (manualOrientationVideoIdRef.current === orientationVideo.id) manualOrientationVideoIdRef.current = null;
      sourceSubscription.remove();
    };
  }, [externalVideo, player, usesLegacyAndroidPiP, video]);
  useEffect(() => {
    if (Platform.OS === "android") {
      void NavigationBar.setVisibilityAsync("hidden").catch(() => {});
    }
    const keepImmersive = setInterval(() => {
      if (Platform.OS === "android") void NavigationBar.setVisibilityAsync("hidden").catch(() => {});
    }, 1200);
    return () => {
      clearInterval(keepImmersive);
      if (Platform.OS === "android") {
        void NavigationBar.setVisibilityAsync("hidden").catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    Animated.timing(controlsAnim, { toValue: controls ? 1 : 0, duration: 180, useNativeDriver: true }).start();
  }, [controls, controlsAnim]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (speedOpen) { setSpeedOpen(false); return true; }
      if (zoomOpen) { setZoomOpen(false); return true; }
      if (abOpen) { setAbOpen(false); return true; }
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [abOpen, onClose, speedOpen, zoomOpen]);
  const videoIndex = ordered.findIndex((item) => item.id === video.id);
  const moveTo = useCallback((direction: -1 | 1) => {
    if (externalVideo) return;
    let index = videoIndex + direction;
    if (shuffle && direction === 1 && ordered.length > 1) {
      index = Math.floor(Math.random() * ordered.length);
      if (index === videoIndex) index = (index + 1) % ordered.length;
    }
    if (loop === 1) index = (index + ordered.length) % ordered.length;
    if (index >= 0 && index < ordered.length) onSelect(ordered[index]);
  }, [externalVideo, loop, onSelect, ordered, shuffle, videoIndex]);
  const hasPrevious = !externalVideo && (loop === 1 || shuffle || videoIndex > 0);
  const hasNext = !externalVideo && (loop === 1 || shuffle || videoIndex < ordered.length - 1);

  const clearActionTipForControlsHide = useCallback(() => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    if (longPressReleaseTimer.current) clearTimeout(longPressReleaseTimer.current);
    longPressTimer.current = null;
    longPressReleaseTimer.current = null;
    longPressTipLabelRef.current = "";
    longPressTipReleasedRef.current = false;
    longPressTipAutoHideElapsedRef.current = false;
    longPressTipReleaseElapsedRef.current = false;
    setLongPressTip("");
    setLongPressTipWidth(null);
    setLongPressTipPosition(null);
  }, [setLongPressTip, setLongPressTipWidth, setLongPressTipPosition]);
  const setControlsVisible = useCallback((visible: boolean) => {
    controlsRef.current = visible;
    setControls(visible);
    if (!visible) clearActionTipForControlsHide();
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = visible ? setTimeout(() => {
      controlsRef.current = false;
      setControls(false);
      clearActionTipForControlsHide();
      hideTimer.current = null;
    }, 3500) : null;
  }, [clearActionTipForControlsHide]);
  useLayoutEffect(() => {
    if (previousVideoIdRef.current === video.id) return;
    previousVideoIdRef.current = video.id;
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (tapTimer.current) clearTimeout(tapTimer.current);
    if (seekSequenceTimer.current) clearTimeout(seekSequenceTimer.current);
    if (seekHintTimer.current) clearTimeout(seekHintTimer.current);
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
    if (screenshotFeedbackTimer.current) clearTimeout(screenshotFeedbackTimer.current);
    hideTimer.current = null;
    tapTimer.current = null;
    seekSequenceTimer.current = null;
    seekHintTimer.current = null;
    unlockTimer.current = null;
    screenshotFeedbackTimer.current = null;
    pendingTap.current = null;
    seekSequence.current = null;
    gestureStart.current = null;
    tapProbe.current = null;
    multiTouchGesture.current = false;
    screenshotLastTapAt.current = 0;
    setPointA(null);
    setPointB(null);
    setSpeed(playerPrefs.speed);
    setQuickSpeedIndex(QUICK_SPEED_START_INDEX);
    setPlayerRate(player, playerPrefs.speed);
    setSpeedOpen(false);
    setAbOpen(false);
    setZoomOpen(false);
    setZoomLabel({ visible: false, percent: 100 });
    setLongPressTip("");
    setLongPressTipWidth(null);
    setLongPressTipPosition(null);
    longPressTipLabelRef.current = "";
    setHint("");
    setGestureHint("");
    setLevelIndicator(null);
    setSideSeekIndicator(null);
    setScreenshotFeedback(null);
    setPlayerError(null);
    setSeeking(false);
    setLocked(false);
    setUnlockVisible(false);
    if (pipVisualModeRef.current) {
      controlsRef.current = true;
      setControls(true);
    } else setControlsVisible(true);
    setDuration(video.duration || 0);
    setSeconds(0);
    setPlaying(false);
    lastProgressBoundaryRef.current = null;
    pipDimensions.current = { width: video.width, height: video.height };
    zoomController.setMode(playerPrefs.fit);
    quickSpeedController.stop();
    const sourceSubscription = player.addListener("sourceLoad", () => {
      const nextDuration = player.duration || video.duration || 0;
      const nextPosition = resumeAt > 0 && (!nextDuration || resumeAt < nextDuration - 2) ? resumeAt : 0;
      if (nextPosition > 0) setPlayerTime(player, nextPosition);
      setSeconds(nextPosition);
      setDuration(nextDuration);
      player.play();
      setPlaying(true);
    });
    return () => sourceSubscription.remove();
  }, [player, quickSpeedController, resumeAt, setControlsVisible, video.duration, video.height, video.id, video.width, zoomController]);
  useEffect(() => {
    controlsRef.current = true;
    hideTimer.current = setTimeout(() => {
      setControlsVisible(false);
    }, 3500);
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (tapTimer.current) clearTimeout(tapTimer.current);
      if (longPressTimer.current) clearTimeout(longPressTimer.current);
      if (longPressReleaseTimer.current) clearTimeout(longPressReleaseTimer.current);
      if (seekSequenceTimer.current) clearTimeout(seekSequenceTimer.current);
      if (seekHintTimer.current) clearTimeout(seekHintTimer.current);
      pendingTap.current = null;
      seekSequence.current = null;
    };
  }, [setControlsVisible]);
  useEffect(() => {
    const endSubscription = player.addListener("playToEnd", () => {
      if (pointA !== null && pointB !== null) {
        setPlayerTime(player, pointA);
        player.play();
        return;
      }
      if (pointA !== null && pointB === null) {
        setPlayerTime(player, pointA);
        player.play();
      } else if (loop === 2) {
        setPlayerTime(player, 0);
        player.play();
      } else if (!externalVideo && shuffle && ordered.length > 1) { let next = Math.floor(Math.random() * ordered.length); if (next === videoIndex) next = (next + 1) % ordered.length; onSelect(ordered[next]); }
      else if (!externalVideo && videoIndex >= 0 && videoIndex < ordered.length - 1) onSelect(ordered[videoIndex + 1]);
      else if (!externalVideo && loop === 1) onSelect(ordered[0]);
    });
    const timer = setInterval(() => {
      const t = player.currentTime || 0;
      const d = player.duration || video.duration || 0;
      const isPlaying = player.playing;
      setSeconds(t);
      setDuration(d);
      setPlaying(isPlaying);
      const progressBoundary = Math.floor(t / 5);
      if (isPlaying && !seeking && Math.floor(t) % 5 === 0 && lastProgressBoundaryRef.current !== progressBoundary) {
        lastProgressBoundaryRef.current = progressBoundary;
        if (!externalVideo) onProgress(video, t, d);
      }
      if (pointA !== null && pointB !== null) {
        if (t >= pointB) setPlayerTime(player, pointA);
        return;
      }
      if (pointB !== null && t >= pointB) setPlayerTime(player, pointA ?? 0);
    }, 1000);
    return () => {
      clearInterval(timer);
      endSubscription.remove();
      if (!externalVideo) onProgress(video, player.currentTime || 0, player.duration || video.duration || 0, true);
    };
  }, [externalVideo, player, video, onProgress, pointA, pointB, loop, shuffle, videoIndex, ordered, onSelect, seeking]);

  const togglePlayback = useCallback(() => {
    if (player.playing) { quickSpeedController.stop(); player.pause(); } else player.play();
    setPlaying(!player.playing);
  }, [player, quickSpeedController]);
  const pipActionHandlerRef = useRef<(event: PipActionEvent) => void>(() => {});
  useLayoutEffect(() => {
    pipActionHandlerRef.current = (event) => {
      try {
        if (event.action === "previous") moveTo(-1);
        else if (event.action === "playPause") togglePlayback();
        else if (event.action === "next") moveTo(1);
      } catch {
        // PiP actions must not interrupt normal player behavior.
      }
    };
  }, [moveTo, togglePlayback]);
  useEffect(() => {
    if (!supportsAndroidPiP) return;
    const removeListener = addPipActionListener((event) => {
      try { pipActionHandlerRef.current(event); } catch { /* PiP actions are best-effort. */ }
    });
    return () => {
      try { removeListener(); } catch { /* The native module may already be unavailable. */ }
      clearPipActions();
    };
  }, [supportsAndroidPiP]);
  useEffect(() => {
    if (!supportsAndroidPiP) return;
    setPipActions(playing, hasPrevious, hasNext);
  }, [hasNext, hasPrevious, loop, playing, shuffle, supportsAndroidPiP, video.id]);
  const seek = useCallback((value: number) => {
    const target = Math.max(0, Math.min(duration || 0, value));
    setPlayerTime(player, target);
    setSeconds(target);
  }, [duration, player]);
  const cycleLoop = () => setLoop((value) => (value + 1) % 3);
  const stamp = (which: "A" | "B") => {
    const setter = which === "A" ? setPointA : setPointB;
    const point = which === "A" ? pointA : pointB;
    if (point !== null) setter(null);
    else if (which === "A") {
      setPointA(seconds);
      if (pointB !== null && pointB <= seconds) setPointB(null);
    } else {
      setPointB(seconds);
      if (pointA === null) setPointA(0);
      if (pointA !== null && pointA >= seconds) setPointA(null);
    }
  };

  const beginGesture = (x: number, y: number, touchCount = 1) => {
    zoomController.updateTouchCount(touchCount);
    if (touchCount > 1) {
      const start = gestureStart.current;
      multiTouchGesture.current = true;
      gestureStart.current = null;
      tapProbe.current = null;
      quickSpeedController.stop();
      setGestureHint("");
      setSeekReadout(null);
      setLevelIndicator(null);
      if (start?.mode === "seek") { setPlayerTime(player, start.seconds); setSeconds(start.seconds); }
      else if (start?.mode === "brightness") void Brightness.setBrightnessAsync(start.brightness).catch(() => {});
      else if (start?.mode === "volume") setPlayerVolume(player, start.volume);
      return;
    }
    if (multiTouchGesture.current) return;
    const current = { x, y, seconds: player.currentTime, brightness: originalBrightness.current, volume: player.volume };
    gestureStart.current = current;
    tapProbe.current = { x, controlsBefore: controlsRef.current, handled: false };
    quickSpeedController.prepareTouch(controlsRef.current);
    void Brightness.getBrightnessAsync().then((brightness) => { if (gestureStart.current === current) current.brightness = brightness; }).catch(() => {});
  };
  const updateGesture = (x: number, y: number, touchCount = 1) => {
    if (multiTouchGesture.current || touchCount > 1) return;
    if (quickSpeedController.isActive) return;
    const start = gestureStart.current;
    if (!start || !viewportHeight) return;
    const dx = x - start.x, dy = y - start.y;
    if (!start.mode && Math.max(Math.abs(dx), Math.abs(dy)) > 12) {
      start.mode = Math.abs(dx) > Math.abs(dy) ? "seek" : start.x < viewportWidth / 3 ? "brightness" : start.x > viewportWidth * 2 / 3 ? "volume" : undefined;
    }
    if (start.mode === "seek") {
      const next = Math.max(0, Math.min(duration, start.seconds + dx * Math.max(0.12, duration / Math.max(viewportWidth, 1))));
      seek(next);
      setSeekReadout({ target: next, delta: next - start.seconds });
      setLevelIndicator(null);
      setGestureHint("seek");
    } else if (start.mode === "brightness") {
      setSeekReadout(null);
      const value = Math.max(0.05, Math.min(1, start.brightness - dy / viewportHeight));
      void Brightness.setBrightnessAsync(value).catch(() => {});
      savePlayerPrefs({ brightness: value });
      setLevelIndicator({ kind: "brightness", level: value });
      setGestureHint("");
    } else if (start.mode === "volume") {
      setSeekReadout(null);
      const value = Math.max(0, Math.min(1, start.volume - dy / viewportHeight));
      setPlayerVolume(player, value);
      setLevelIndicator({ kind: "volume", level: value });
      setGestureHint("");
    }
  };
  const finishGesture = (touchCount = 0) => {
    zoomController.updateTouchCount(touchCount);
    if (multiTouchGesture.current || touchCount > 0) {
      gestureStart.current = null;
      tapProbe.current = null;
      if (touchCount === 0) multiTouchGesture.current = false;
      return;
    }
    const mode = gestureStart.current?.mode;
    gestureStart.current = null;
    const probe = tapProbe.current;
    if (!mode && probe) {
      setTimeout(() => {
        if (!probe.handled && !quickSpeedController.longPressRecognized) {
          const zone = probe.x < viewportWidth / 3 ? "left" : probe.x > viewportWidth * 2 / 3 ? "right" : "middle";
          onTapDiagnostic({ zone, gesture: "unrecognized", controlsBefore: probe.controlsBefore, controlsAfter: controlsRef.current, handlerRan: false, handler: "touch received; tap gesture not recognized" });
        }
        if (tapProbe.current === probe) tapProbe.current = null;
      }, 0);
    } else tapProbe.current = null;
    if (mode) setTimeout(() => { setGestureHint(""); setSeekReadout(null); setLevelIndicator(null); }, 750);
  };
  const applySeekSequence = useCallback((sequence: SideSeekSequence, seeks: number) => {
    const nextSequence = { ...sequence, seeks };
    const direction = sequence.side === "right" ? 1 : -1;
    const maxDuration = duration || player.duration || video.duration || 0;
    const rawTarget = sequence.basePosition + direction * 10 * seeks;
    const target = Math.max(0, maxDuration > 0 ? Math.min(maxDuration, rawTarget) : rawTarget);
    nextSequence.targetPosition = target;
    setPlayerTime(player, target);
    setSeconds(target);
    seekSequence.current = nextSequence;
    setSideSeekIndicator({ direction, seconds: 10 * seeks });
    if (seekSequenceTimer.current) clearTimeout(seekSequenceTimer.current);
    seekSequenceTimer.current = setTimeout(() => {
      if (seekSequence.current === nextSequence) {
        seekSequence.current = null;
        seekSequenceTimer.current = null;
        setControlsVisible(nextSequence.controlsBefore);
      }
    }, 600);
    setHint(`${direction > 0 ? "+" : "−"}${10 * seeks}`);
    if (seekHintTimer.current) clearTimeout(seekHintTimer.current);
    seekHintTimer.current = setTimeout(() => {
      setHint("");
      setSideSeekIndicator(null);
      seekHintTimer.current = null;
    }, 700);
  }, [duration, player, setControlsVisible, setHint, video.duration]);
  const handleTap = useCallback((x: number, width: number) => {
    const zone: "left" | "middle" | "right" = x < width / 3 ? "left" : x > (width * 2) / 3 ? "right" : "middle";
    const controlsRead = controlsRef.current;
    const tapPosition = Number.isFinite(player.currentTime) ? player.currentTime : seconds;
    const probe = tapProbe.current;
    if (probe) probe.handled = true;
    if (locked) {
      setUnlockVisible(true);
      if (unlockTimer.current) clearTimeout(unlockTimer.current);
      unlockTimer.current = setTimeout(() => setUnlockVisible(false), 2000);
      onTapDiagnostic({ zone, gesture: "single", controlsBefore: controlsRead, controlsAfter: controlsRef.current, handlerRan: true, handler: "locked-tap" });
      return;
    }
    if (zone === "middle") {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      if (seekSequenceTimer.current) clearTimeout(seekSequenceTimer.current);
      seekSequenceTimer.current = null;
      const sequence = seekSequence.current;
      if (sequence) setControlsVisible(sequence.controlsBefore);
      seekSequence.current = null;
      tapTimer.current = null;
      pendingTap.current = null;
      togglePlayback();
      onTapDiagnostic({ zone, gesture: "single", controlsBefore: controlsRead, controlsAfter: controlsRef.current, handlerRan: true, handler: "middle-play-pause" });
      return;
    }
    const sequence = seekSequence.current;
    if (sequence) {
      if (sequence.side === zone) {
        applySeekSequence(sequence, sequence.seeks + 1);
        onTapDiagnostic({ zone, gesture: "single", controlsBefore: controlsRead, controlsAfter: controlsRef.current, handlerRan: true, handler: "seek-sequence-accumulate" });
      } else {
        applySeekSequence({ side: zone, controlsBefore: sequence.controlsBefore, basePosition: sequence.targetPosition, targetPosition: sequence.targetPosition, seeks: 0 }, 1);
        onTapDiagnostic({ zone, gesture: "single", controlsBefore: controlsRead, controlsAfter: controlsRef.current, handlerRan: true, handler: "seek-sequence-side-switch" });
      }
      return;
    }
    const pending = pendingTap.current;
    if (pending?.side === zone && tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      pendingTap.current = null;
      applySeekSequence({ side: zone, controlsBefore: pending.controlsBefore, basePosition: pending.startPosition, targetPosition: pending.startPosition, seeks: 0 }, 1);
      setControlsVisible(pending.controlsBefore);
      onTapDiagnostic({ zone, gesture: "double", controlsBefore: pending.controlsBefore, controlsAfter: controlsRef.current, handlerRan: true, handler: "double-tap-seek-sequence" });
      return;
    }
    if (tapTimer.current) clearTimeout(tapTimer.current);
    const controlsBefore = controlsRef.current;
    const nextPending: SideTap = { side: zone, controlsBefore, startPosition: tapPosition };
    pendingTap.current = nextPending;
    setControlsVisible(!controlsBefore);
    tapTimer.current = setTimeout(() => {
      if (pendingTap.current === nextPending) pendingTap.current = null;
      tapTimer.current = null;
    }, 300);
    onTapDiagnostic({ zone, gesture: "single", controlsBefore: controlsRead, controlsAfter: controlsRef.current, handlerRan: true, handler: "single-side-toggle" });
  }, [applySeekSequence, locked, onTapDiagnostic, player, seconds, setControlsVisible, setUnlockVisible, togglePlayback]);
  useLayoutEffect(() => {
    quickSpeedController.setTapHandler((x) => handleTap(x, viewportWidth));
    return () => quickSpeedController.setTapHandler(null);
  }, [handleTap, quickSpeedController, viewportWidth]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") quickSpeedController.stop();
      else if (pipExitPauseTimer.current) {
        clearTimeout(pipExitPauseTimer.current);
        pipExitPauseTimer.current = null;
      }
    });
    return () => subscription.remove();
  }, [quickSpeedController]);
  const playerGesture = useMemo(() => createPlayerGesture(quickSpeedController, viewportWidth, zoomController), [quickSpeedController, viewportWidth, zoomController]);
  useEffect(() => { savePlayerPrefs({ speed }); }, [speed]);
  const toggleFit = (value: ZoomMode) => { zoomController.setMode(value); if (value !== "custom") savePlayerPrefs({ fit: value }); setZoomOpen(false); };
  const openZoomMenu = () => { setAbOpen(false); setSpeedOpen(false); setZoomOpen(true); };
  const openSpeedPanel = () => { setAbOpen(false); setZoomOpen(false); setSpeedOpen(true); };
  const toggleAbPanel = () => { setSpeedOpen(false); setZoomOpen(false); setAbOpen((value) => !value); };
  const hideActionTip = (label?: string) => {
    if (label && longPressTipLabelRef.current !== label) return;
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    if (longPressReleaseTimer.current) clearTimeout(longPressReleaseTimer.current);
    longPressTimer.current = null;
    longPressReleaseTimer.current = null;
    longPressTipLabelRef.current = "";
    longPressTipReleasedRef.current = false;
    longPressTipAutoHideElapsedRef.current = false;
    longPressTipReleaseElapsedRef.current = false;
    setLongPressTip("");
    setLongPressTipWidth(null);
    setLongPressTipPosition(null);
  };
  const showActionTip = (label: string, key: string) => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    if (longPressReleaseTimer.current) clearTimeout(longPressReleaseTimer.current);
    longPressTipLabelRef.current = label;
    longPressTipReleasedRef.current = false;
    longPressTipAutoHideElapsedRef.current = false;
    longPressTipReleaseElapsedRef.current = false;
    setLongPressTip(label);
    setLongPressTipPosition(null);
    setLongPressTipWidth(null);
    playerViewportRef.current?.measureInWindow((viewportX, viewportY) => {
      actionButtonRefs.current[key]?.measureInWindow((x, y, _width, height) => {
        if (longPressTipLabelRef.current === label) setLongPressTipPosition({ left: x - viewportX, top: y - viewportY + height + 22 });
      });
    });
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null;
      longPressTipAutoHideElapsedRef.current = true;
      if (!longPressTipReleasedRef.current || longPressTipReleaseElapsedRef.current) hideActionTip(label);
    }, ACTION_TIP_AUTO_HIDE_MS);
  };
  const clearActionTip = (label: string) => {
    if (longPressTipLabelRef.current !== label) return;
    longPressTipReleasedRef.current = true;
    if (longPressTipAutoHideElapsedRef.current) {
      if (longPressTipReleaseElapsedRef.current) hideActionTip(label);
      return;
    }
    if (longPressReleaseTimer.current) clearTimeout(longPressReleaseTimer.current);
    longPressReleaseTimer.current = setTimeout(() => {
      longPressReleaseTimer.current = null;
      longPressTipReleaseElapsedRef.current = true;
      if (longPressTipAutoHideElapsedRef.current) hideActionTip(label);
    }, ACTION_TIP_MIN_AFTER_RELEASE_MS);
  };
  const rotateManually = useCallback(() => {
    const videoId = video.id;
    manualOrientationVideoIdRef.current = videoId;
    flipPlayerOrientation(player, viewportWidth > viewportHeight, () => setHint("Rotation is not supported on this device"), () => manualOrientationVideoIdRef.current === videoId);
  }, [player, setHint, video.id, viewportHeight, viewportWidth]);
  const renderActionButton = (key: string, label: string, content: React.ReactNode, onPress: () => void, active = false) => (
    <Pressable ref={(node) => { actionButtonRefs.current[key] = node; }} key={key} accessibilityLabel={label} onLongPress={() => showActionTip(label, key)} onPressOut={() => clearActionTip(label)} onPress={onPress} delayLongPress={400} style={[styles.playerActionButton, { width: topActionDiameter, height: topActionDiameter }]}>
      <View style={[styles.playerActionCircle, { width: topActionDiameter, height: topActionDiameter, borderRadius: topActionDiameter / 2, backgroundColor: active ? C.blue : tint("#1c1c1e") }]}>{content}</View>
    </Pressable>
  );
  const activeTipWidth = longPressTipWidth ?? Math.ceil(longPressTip.length * 9 + 30);
  const activeTipLeft = longPressTipPosition ? Math.max(0, Math.min(longPressTipPosition.left, viewportWidth - activeTipWidth)) : 0;
  const quickSpeedText = (value: number) => `${Number.isInteger(value) ? value.toFixed(1) : value}x`;
  const quickSpeedPanelWidth = Math.min(373, Math.max(1, viewportWidth - 32));
  const seekReadoutVisible = gestureHint === "seek" && seekReadout !== null;
  const seekReadoutProgress = duration > 0 && Number.isFinite(duration) ? Math.max(0, Math.min(1, seconds / duration)) : 0;

  return <View pointerEvents={pipVisualMode ? "none" : "auto"} style={[styles.playerScreen, StyleSheet.absoluteFill, { zIndex: 999, elevation: 999 }, pipVisualMode && { backgroundColor: "transparent" }]}>
      <StatusBar hidden />
      <View ref={playerViewportRef} style={[styles.videoViewport, pipVisualMode ? { width: "100%", height: "100%" } : StyleSheet.absoluteFill, !pipVisualMode && { top: playerViewportTopInset }, pipVisualMode && { backgroundColor: "transparent" }]} onLayout={(event) => { if (pipVisualModeRef.current) return; const { width, height } = event.nativeEvent.layout; zoomController.setLayout(width, height, video.width, video.height, PixelRatio.get()); setViewportWidth(width); setViewportHeight(height); }}>
        <VideoView ref={videoView} player={player} style={[styles.videoView, { opacity: pipVisualMode || orientationReady ? 1 : 0, transform: pipVisualMode ? [] : [{ scale: zoomController.renderScale }, { translateX: zoomController.panX }, { translateY: zoomController.panY }] }]} contentFit={pipVisualMode ? "contain" : fit === "stretch" ? "fill" : "contain"} nativeControls={false} allowsPictureInPicture startsPictureInPictureAutomatically={supportsAndroidPiP && pipPlaybackActive} onPictureInPictureStart={handlePictureInPictureStart} onPictureInPictureStop={handlePictureInPictureStop} />
        {!pipVisualMode ? <>
        <GestureDetector gesture={playerGesture}><View pointerEvents="box-only" style={StyleSheet.absoluteFill} onTouchStart={(event) => beginGesture(event.nativeEvent.locationX, event.nativeEvent.locationY, event.nativeEvent.touches.length)} onTouchMove={(event) => updateGesture(event.nativeEvent.locationX, event.nativeEvent.locationY, event.nativeEvent.touches.length)} onTouchEnd={(event) => finishGesture(event.nativeEvent.touches.length)} onTouchCancel={(event) => finishGesture(event.nativeEvent.touches.length)} /></GestureDetector>
        {quickSpeedPillMode ? <View pointerEvents="none" style={styles.quickSpeedOverlay}><View style={[styles.quickSpeedPanel, quickSpeedPillMode === "steps" ? styles.quickSpeedExpanded : styles.quickSpeedCollapsed, quickSpeedPillMode === "steps" ? { width: quickSpeedPanelWidth } : null]}>{quickSpeedPillMode === "steps" ? <>
          <View style={styles.quickSpeedTicks}><View style={styles.quickSpeedEdgeLabel} /><View style={styles.quickSpeedTickTrack}>{QUICK_SPEED_STEPS.slice(1, -1).map((value, index) => { const stepIndex = index + 1; const active = stepIndex === quickSpeedIndex; return <Text key={value} style={[styles.quickSpeedTickLabel, { left: `${(stepIndex / (QUICK_SPEED_STEPS.length - 1)) * 100}%` }, active && styles.quickSpeedTickActive]}>{quickSpeedText(value)}</Text>; })}</View><View style={styles.quickSpeedEdgeLabel} /></View>
          <View style={styles.quickSpeedSliderRow}><Text style={styles.quickSpeedEndLabel}>{quickSpeedText(QUICK_SPEED_STEPS[0])}</Text><View style={styles.quickSpeedTrackArea}><View style={styles.quickSpeedTrack} />{QUICK_SPEED_STEPS.slice(1, -1).map((value, index) => { const stepIndex = index + 1; return <View key={value} style={[styles.quickSpeedDot, { left: `${(stepIndex / (QUICK_SPEED_STEPS.length - 1)) * 100}%` }]} />; })}<View style={[styles.quickSpeedKnob, { left: `${(quickSpeedIndex / (QUICK_SPEED_STEPS.length - 1)) * 100}%` }]} /></View><Text style={styles.quickSpeedEndLabel}>{quickSpeedText(QUICK_SPEED_STEPS[QUICK_SPEED_STEPS.length - 1])}</Text></View>
          <View style={styles.quickSpeedCaptionRow}><View style={styles.quickSpeedIcon}><View style={styles.quickSpeedIconLeft} /><View style={styles.quickSpeedIconRight} /></View><Text style={styles.quickSpeedCaption}>{quickSpeedText(QUICK_SPEED_STEPS[quickSpeedIndex])} Speed Playing</Text></View>
        </> : <View style={styles.quickSpeedCaptionRow}><View style={styles.quickSpeedIcon}><View style={styles.quickSpeedIconLeft} /><View style={styles.quickSpeedIconRight} /></View><Text style={styles.quickSpeedCaption}>{quickSpeedText(QUICK_SPEED_STEPS[quickSpeedIndex])} Speed Playing</Text></View>}</View></View> : null}
        {zoomLabel.visible ? <View pointerEvents="none" style={{ position: "absolute", top: Math.max(72, safeInsets.top + 56), alignSelf: "center", paddingHorizontal: 14, paddingVertical: 7, borderRadius: 18, backgroundColor: "rgba(20,20,20,0.82)", zIndex: 11 }}><Text style={{ color: "#fff", fontSize: 13, fontWeight: "600" }}>{zoomLabel.percent}%</Text></View> : null}
        {screenshotFeedback ? <View pointerEvents="none" style={{ position: "absolute", bottom: Math.max(88, safeInsets.bottom + 84), alignSelf: "center", paddingHorizontal: 14, paddingVertical: 7, borderRadius: 18, backgroundColor: "rgba(20,20,20,0.82)", zIndex: 12 }}><Text style={{ color: "#fff", fontSize: 13, fontWeight: "600" }}>{screenshotFeedback === "saved" ? "Screenshot saved" : "Couldn't save screenshot"}</Text></View> : null}
        {playerError ? <View style={styles.playerError}><Text style={styles.playerErrorTitle}>{externalVideo ? `Unable to play ${displayName(video.filename)}` : "Unable to play this video"}</Text>{externalVideo ? <Text style={styles.playerErrorCopy}>The video could not be opened.</Text> : <><Text style={styles.playerErrorCopy}>Source tried: {sourceUri}</Text><Text style={styles.playerErrorCopy}>Player error: {playerError}</Text></>}</View> : null}
        {((hint && !sideSeekIndicator) || gestureHint && gestureHint !== "seek") ? <View pointerEvents="none" style={styles.playerHint}><Text style={styles.playerHintText}>{gestureHint !== "seek" ? gestureHint || hint : hint}</Text></View> : null}
        {locked && unlockVisible ? <Pressable onTouchEnd={(event) => event.stopPropagation()} onPress={() => { setLocked(false); setUnlockVisible(false); setControlsVisible(true); }} style={[styles.unlockButton, { top: 8, left: playerLeftInset }]}><Ionicons name="lock-closed" size={28} color="#fff" /></Pressable> : null}
        <Animated.View pointerEvents={controls && !locked ? "box-none" : "none"} style={[styles.playerControls, { opacity: controlsAnim }]}>
          <Animated.View pointerEvents="box-none" style={[styles.playerTop, { paddingTop: 8, paddingLeft: playerLeftInset, paddingRight: playerRightInset, transform: [{ translateY: controlsAnim.interpolate({ inputRange: [0, 1], outputRange: [-260, 0] }) }] }]}>
            <View pointerEvents="box-none" style={styles.playerTitleRow}>
              <IconButton name="arrow-back" label="Back" onPress={onClose} />
              <Text pointerEvents="none" numberOfLines={1} ellipsizeMode="tail" style={styles.playerTitle}>{displayName(video.filename)}</Text>
              {streaming && /^https?:/.test(video.uri) ? <IconButton name="download-outline" label="Download" onPress={() => onDownload(video)} /> : null}
              {streaming && /^https?:/.test(video.uri) ? <IconButton name="save-outline" label="Save to Online Library" onPress={() => { player.pause(); onSave(video, duration); }} /> : null}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.topActions} contentContainerStyle={styles.topActionsContent}>
              {renderActionButton("ab", "A - B Repeat", <View style={styles.abActionGlyph}><Text style={[styles.abActionText, { fontSize: topActionTextSize, lineHeight: topActionTextSize }]}>A→</Text><Text style={[styles.abActionText, { fontSize: topActionTextSize, lineHeight: topActionTextSize }]}>←B</Text></View>, toggleAbPanel, pointA !== null || pointB !== null)}
              {renderActionButton("speed", "Speed", <Text style={[styles.speedActionText, { fontSize: topActionTextSize }]}>{Number(speed.toFixed(2))}X</Text>, openSpeedPanel, speed !== 1)}
              <Pressable ref={(node) => { actionButtonRefs.current.screenshot = node; }} key="screenshot" accessibilityLabel="Screenshot" onLongPress={() => showActionTip("Screenshot", "screenshot")} onPressOut={() => clearActionTip("Screenshot")} onPress={captureScreenshot} delayLongPress={400} style={[styles.playerActionButton, { width: topActionDiameter, height: topActionDiameter }]}>
                <View style={[styles.playerActionCircle, { width: topActionDiameter, height: topActionDiameter, borderRadius: topActionDiameter / 2, backgroundColor: tint("#1c1c1e") }]}><View style={{ width: topActionIconSize, height: topActionIconSize, alignItems: "center", justifyContent: "center" }}><MCI name="scan-helper" size={topActionIconSize} color="#fff" /><View style={{ position: "absolute", width: Math.max(5, topActionIconSize * 0.24), height: Math.max(5, topActionIconSize * 0.24), borderWidth: 1, borderColor: "#fff" }} /></View></View>
              </Pressable>
              <Pressable ref={(node) => { actionButtonRefs.current.rotation = node; }} key="rotation" accessibilityLabel="Rotation" onLongPress={() => showActionTip("Rotation", "rotation")} onPressOut={() => clearActionTip("Rotation")} onPress={rotateManually} delayLongPress={400} style={[styles.playerActionButton, { width: topActionDiameter, height: topActionDiameter }]}>
                <View style={[styles.playerActionCircle, { width: topActionDiameter, height: topActionDiameter, borderRadius: topActionDiameter / 2, backgroundColor: tint("#1c1c1e") }]}><MCI name="square-rounded-outline" size={Math.round(topActionIconSize * 0.72)} color="#fff" style={{ transform: [{ rotate: "30deg" }] }} /></View>
              </Pressable>
              {renderActionButton("shuffle", "Shuffle", <Ionicons name="shuffle" size={topActionIconSize} color="#fff" />, () => setShuffle((value) => !value), shuffle)}
              {renderActionButton("loop", loop === 0 ? "Loop off" : loop === 1 ? "Loop list" : "Loop one", <View style={[styles.loopActionGlyph, { width: topActionIconSize + 6, height: topActionIconSize + 6 }]}><MCI name="repeat" size={topActionIconSize} color="#fff" />{loop === 2 ? <Text style={styles.loopOne}>1</Text> : null}</View>, cycleLoop, loop !== 0)}
            </ScrollView>
          </Animated.View>
          <Animated.View pointerEvents="box-none" style={[styles.playerBottom, { paddingLeft: bottomLeftInset, paddingRight: bottomRightInset, paddingBottom: Math.max(16, safeInsets.bottom), transform: [{ translateY: controlsAnim.interpolate({ inputRange: [0, 1], outputRange: [180, 0] }) }] }]}>
            <View pointerEvents="box-none" style={styles.seekRow}><Text pointerEvents="none" style={styles.seekTime}>{formatPlayerTime(seconds)}</Text>{streaming ? <View style={{ flex: 1, justifyContent: "center" }}><View pointerEvents="none" style={{ position: "absolute", left: 16, right: 16, height: 2, backgroundColor: "#66666A" }}><View style={{ width: `${bufferedPercent}%`, height: "100%", backgroundColor: "#FFFFFF" }} /></View><Slider value={duration ? seconds / duration : 0} minimumValue={0} maximumValue={1} minimumTrackTintColor={C.blue} maximumTrackTintColor="transparent" thumbTintColor={C.blue} onSlidingStart={() => setSeeking(true)} onValueChange={(value) => setSeconds(value * duration)} onSlidingComplete={(value) => { seek(value * duration); setSeeking(false); }} style={{ width: "100%" }} /></View> : <Slider value={duration ? seconds / duration : 0} minimumValue={0} maximumValue={1} minimumTrackTintColor={C.blue} maximumTrackTintColor="#66666A" thumbTintColor={C.blue} onSlidingStart={() => setSeeking(true)} onValueChange={(value) => setSeconds(value * duration)} onSlidingComplete={(value) => { seek(value * duration); setSeeking(false); }} style={{ flex: 1 }} />}<Text pointerEvents="none" style={styles.seekTime}>{formatPlayerTime(duration)}</Text></View>
            <View pointerEvents="box-none" style={styles.transportRow}>
              <View pointerEvents="box-none" style={[styles.transportLeft, { width: transportButtonSize * 2 + 10 }]}>
                <Pressable onPress={() => { quickSpeedController.stop(); setLocked(true); setControlsVisible(false); setUnlockVisible(false); }} style={[styles.transportButton, { width: transportButtonSize, height: 44 }]}><Ionicons name="lock-closed-outline" size={transportIconSize} color="#fff" /></Pressable>
              </View>
              <View pointerEvents="box-none" style={styles.transportCenter}>
                <Pressable onPress={() => moveTo(-1)} style={[styles.transportButton, { width: transportButtonSize, height: 44 }]}><Ionicons name="play-skip-back" size={transportIconSize} color="#fff" /></Pressable>
                <Pressable onPress={togglePlayback} style={[styles.transportButton, { width: transportButtonSize, height: 44 }]}><Ionicons name={playing ? "pause" : "play"} size={transportIconSize} color="#fff" /></Pressable>
                <Pressable onPress={() => moveTo(1)} style={[styles.transportButton, { width: transportButtonSize, height: 44 }]}><Ionicons name="play-skip-forward" size={transportIconSize} color="#fff" /></Pressable>
              </View>
              <View pointerEvents="box-none" style={[styles.transportRight, { width: transportButtonSize * 2 + 10 }]}>
                <Pressable accessibilityLabel="Zoom mode" onPressIn={() => { zoomButtonLongPress.current = false; }} onLongPress={() => { zoomButtonLongPress.current = true; openZoomMenu(); }} delayLongPress={400} onPress={() => { if (zoomButtonLongPress.current) { zoomButtonLongPress.current = false; return; } setAbOpen(false); setSpeedOpen(false); setZoomOpen(false); zoomController.cycleMode(); }} style={[styles.transportButton, { width: transportButtonSize, height: 44 }]}><View style={[styles.zoomGlyphFrame, { width: Math.min(30, transportButtonSize), height: 22 }]}><MCI name="arrow-left-right" size={Math.min(22, transportIconSize)} color="#fff" /></View></Pressable>
                <Pressable onPress={() => { void videoView.current?.startPictureInPicture().catch(() => setHint("Picture-in-picture is not available")); }} style={[styles.transportButton, { width: transportButtonSize, height: 44 }]}><View style={{ width: transportIconSize, height: transportIconSize, alignItems: "center", justifyContent: "center" }}><MCI name="picture-in-picture-bottom-right" size={transportIconSize} color="#fff" /><MCI name="arrow-top-left" size={Math.max(6, Math.round(transportIconSize * 0.42))} color="#fff" style={{ position: "absolute", left: transportIconSize * 0.16, top: transportIconSize * 0.16 }} /></View></Pressable>
              </View>
            </View>
          </Animated.View>
        </Animated.View>
        {longPressTip && longPressTipPosition ? <View pointerEvents="none" style={[styles.longPressTip, { width: activeTipWidth, left: activeTipLeft, top: longPressTipPosition.top }]}><Text numberOfLines={1} ellipsizeMode="clip" onTextLayout={(event) => { if (longPressTipLabelRef.current !== longPressTip) return; const textWidth = event.nativeEvent.lines[0]?.width; if (typeof textWidth === "number") { const width = Math.ceil(textWidth + 30); setLongPressTipWidth((current) => current === width ? current : width); } }} style={[styles.longPressTipText, { flexShrink: 0 }]}>{longPressTip}</Text></View> : null}
        {abOpen ? <View style={styles.abPanel}><View style={styles.abHeader}><Text style={styles.abTitle}>A - B Repeat</Text><Pressable accessibilityLabel="Close A-B Repeat" onPress={() => setAbOpen(false)}><Ionicons name="close" size={22} color="#fff" /></Pressable></View><View style={styles.abButtons}><Pressable onPress={() => stamp("A")} style={styles.abButton}><Text style={styles.abText}>{pointA === null ? "A" : `A  ${formatDuration(pointA)}`}</Text></Pressable><Text style={{ color: C.tertiary }}>↔</Text><Pressable onPress={() => stamp("B")} style={styles.abButton}><Text style={styles.abText}>{pointB === null ? "B" : `B  ${formatDuration(pointB)}`}</Text></Pressable></View></View> : null}
        {zoomOpen ? <View style={[StyleSheet.absoluteFill, { zIndex: 21 }]}><Pressable style={StyleSheet.absoluteFill} onPress={() => setZoomOpen(false)} /><View style={styles.zoomPanel}><View style={styles.abHeader}><Text style={styles.abTitle}>Zoom</Text><Pressable accessibilityLabel="Close zoom menu" onPress={() => setZoomOpen(false)}><Ionicons name="close" size={22} color="#fff" /></Pressable></View><View style={[styles.zoomChoices, { flexWrap: "wrap" }]}>{ZOOM_MODE_OPTIONS.map(({ key, label }) => <Pressable key={key} onPress={() => toggleFit(key)} style={[styles.zoomChoice, { flexBasis: "30%" }, fit === key && styles.speedChipOn]}><Text style={styles.abText}>{label}</Text></Pressable>)}</View></View></View> : null}
        {speedOpen ? <View style={styles.speedLayer}><Pressable style={StyleSheet.absoluteFill} onPress={() => setSpeedOpen(false)} /><View style={styles.speedPanel}><Text style={styles.speedTitle}>Playback speed</Text><Text style={styles.speedValue}>{speed.toFixed(2)}×</Text><Slider minimumValue={0.25} maximumValue={4} step={0.05} value={speed} minimumTrackTintColor={C.blue} maximumTrackTintColor="#555" thumbTintColor="#fff" onValueChange={setSpeed} onSlidingComplete={(value) => { setSpeed(value); setPlayerRate(player, value); }} /><View style={styles.speedChips}>{[0.25, 0.5, 1, 1.5, 2, 2.5, 3, 4].map((value) => <Pressable key={value} onPress={() => { setSpeed(value); setPlayerRate(player, value); }} style={[styles.speedChip, speed === value && styles.speedChipOn]}><Text style={styles.speedChipText}>{value}×</Text></Pressable>)}</View><Pressable onPress={() => { setSpeed(1); setPlayerRate(player, 1); }}><Text style={styles.resetSpeed}>Reset</Text></Pressable></View></View> : null}
        </> : null}
      </View>
      {sideSeekIndicator ? <View pointerEvents="none" style={[styles.sideSeekIndicator, { left: sideSeekIndicator.direction < 0 ? "16.6667%" : "83.3333%" }]}>
        <MCI name={sideSeekIndicator.direction < 0 ? "rewind" : "fast-forward"} size={22} color="#FFFFFF" style={styles.sideSeekIcon} />
        <Text style={styles.sideSeekLabel}>{`${sideSeekIndicator.seconds}s`}</Text>
      </View> : null}
      {levelIndicator ? <View pointerEvents="none" style={{ position: "absolute", top: "50%", left: levelIndicator.kind === "volume" ? safeInsets.left + 37 : undefined, right: levelIndicator.kind === "brightness" ? safeInsets.right + 37 : undefined, width: 48, height: 165, marginTop: -82.5, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.45)", zIndex: 40 }}>
        <Text style={{ position: "absolute", top: 4, width: 48, color: "#FFFFFF", fontSize: 14, lineHeight: 18, fontWeight: "600", textAlign: "center" }}>{`${Math.round(levelIndicator.level * 100)}%`}</Text>
        <View style={{ position: "absolute", top: 30, left: 21.75, width: 4.5, height: 105, borderRadius: 3, backgroundColor: "#4D4D4D", overflow: "hidden" }}>
          <View style={{ position: "absolute", bottom: 0, left: 0, width: 4.5, height: Math.max(0, Math.min(105, levelIndicator.level * 105)), borderRadius: 3, backgroundColor: "#3C8CEF" }} />
        </View>
        <View style={{ position: "absolute", top: levelIndicator.kind === "brightness" ? 137 : 139, left: 0, width: 48, height: 26, alignItems: "center", justifyContent: "center" }}>
          {levelIndicator.kind === "brightness" ? <MCI name="brightness-6" size={26} color="#FFFFFF" /> : <MCI name={levelIndicator.level === 0 ? "volume-off" : "volume-high"} size={22} color="#FFFFFF" />}
        </View>
      </View> : null}
      {streaming && buffering && !playerError && !pipVisualMode && !seekReadoutVisible ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}><ActivityIndicator size="large" color="#FFFFFF" /></View> : null}
      {seekReadoutVisible ? <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View style={{ ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: "#FFFFFF", fontSize: 54, lineHeight: 54, fontWeight: "600", textShadowColor: "rgba(0,0,0,0.35)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 }}>{formatSeekReadoutTime(seekReadout.target)}</Text>
          <Text style={{ color: "#FFFFFF", fontSize: 35, lineHeight: 42, fontWeight: "600", marginTop: -7, textShadowColor: "rgba(0,0,0,0.35)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 }}>{`[${formatSeekReadoutDelta(seekReadout.delta)}]`}</Text>
        </View>
        {(!controls || locked) && duration > 0 && Number.isFinite(duration) ? <View style={{ position: "absolute", left: isLandscape ? 56 : 8, right: isLandscape ? 56 : 8, bottom: safeInsets.bottom + 21, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ color: "#FFFFFF", fontSize: 13, lineHeight: 16, fontWeight: "400", fontVariant: ["tabular-nums"] }}>{formatSeekReadoutTime(seekReadout.target)}</Text>
          <View style={{ flex: 1, height: 16, marginLeft: isLandscape ? 26 : 12, marginRight: isLandscape ? 26 : 12, justifyContent: "center" }}>
            <View style={{ height: 3, borderRadius: 2, backgroundColor: "#4D4D4D" }}>
              {streaming ? <View style={{ position: "absolute", left: 0, top: 0, width: `${bufferedPercent}%`, height: 3, borderRadius: 2, backgroundColor: "#FFFFFF" }} /> : null}
              <View style={{ width: `${seekReadoutProgress * 100}%`, height: 3, borderRadius: 2, backgroundColor: ACCENT_SEEK }} />
            </View>
            <View style={{ position: "absolute", left: `${seekReadoutProgress * 100}%`, top: 0, width: 16, height: 16, marginLeft: -8, borderRadius: 8, backgroundColor: ACCENT_SEEK }} />
          </View>
          <Text style={{ color: "#FFFFFF", fontSize: 13, lineHeight: 16, fontWeight: "400", fontVariant: ["tabular-nums"] }}>{formatSeekReadoutTime(duration)}</Text>
        </View> : null}
      </View> : null}
  </View>;
}
export default function HomeScreen() {
  const [lexendLoaded] = useFonts({ Lexend_400Regular, Lexend_500Medium });
  const safeInsets = useSafeAreaInsets();
  const [portraitStatusInset] = useState(() => {
    const statusBarHeight = NativeStatusBar.currentHeight;
    return statusBarHeight != null && statusBarHeight > 0 ? statusBarHeight : safeInsets.top;
  });
  const libraryWindowDimensions = useWindowDimensions();
  const [screenDimensions, setScreenDimensions] = useState(() => Dimensions.get("screen"));
  useFocusEffect(useCallback(() => {
    setPlayedClockScreenFocused(true);
    if (Platform.OS === "android") void NavigationBar.setVisibilityAsync("hidden").catch(() => {});
    return () => setPlayedClockScreenFocused(false);
  }, []));
  useEffect(() => {
    setPlayedClockAppForeground(AppState.currentState === "active");
    if (Platform.OS === "android") void NavigationBar.setVisibilityAsync("hidden").catch(() => {});
    const subscription = AppState.addEventListener("change", (state) => {
      setPlayedClockAppForeground(state === "active");
      if (state === "active" && Platform.OS === "android") void NavigationBar.setVisibilityAsync("hidden").catch(() => {});
    });
    return () => {
      subscription.remove();
      setPlayedClockAppForeground(false);
    };
  }, []);
  const [data, setData] = useState<LocalLibraryData>(defaultLocalData);
  const [loaded, setLoaded] = useState(false);
  const [allVideos, setVideos] = useState<PlayerVideo[]>([]);
  const downloads = useDownloads();
  // Downloaded files are listed only under Downloads; copies kept elsewhere appear as usual.
  const downloadedPaths = downloads.items.map((item) => item.path).join("\n");
  const videos = useMemo(() => {
    if (!downloadedPaths) return allVideos;
    const hidden = new Set(downloadedPaths.split("\n"));
    const plain = (value: string) => { try { return decodeURIComponent(value.replace(/^file:\/\//, "")); } catch { return value; } };
    return allVideos.filter((video) => !hidden.has(plain(video.id)) && !hidden.has(plain(video.uri)));
  }, [allVideos, downloadedPaths]);
  const [metadataByVideoId, setMetadataByVideoId] = useState<Record<string, VideoMetadata>>({});
  const metadataByVideoIdRef = useRef<Record<string, VideoMetadata>>({});
  const [folders, setFolders] = useState<VideoFolder[]>([]);
  const [scanned, setScanned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, setVideoAccess] = useState<"all" | "limited" | "none">("none");
  const [notice, setNotice] = useState("");
  const [allFilesGranted, setAllFilesGranted] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ foldersScanned: number; currentPath: string } | null>(null);
  const [showView, setShowView] = useState(false);
  const [sortGridWidth, setSortGridWidth] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsDiagnosticsExpanded, setSettingsDiagnosticsExpanded] = useState(false);
  const filenSignInTiming = useSyncExternalStore(subscribeToFilenSignInTiming, getLastFilenSignInTiming, getLastFilenSignInTiming);
  const filenKeyDerivationMode = useSyncExternalStore(subscribeToFilenKeyDerivationMode, getFilenKeyDerivationMode, getFilenKeyDerivationMode);
  const [filenAccountPanelOpen, setFilenAccountPanelOpen] = useState(false);
  const [filenAccountEmail, setFilenAccountEmail] = useState<string | null>(null);
  const [filenAccountEmailLoaded, setFilenAccountEmailLoaded] = useState(false);
  const [filenAccountEmailInput, setFilenAccountEmailInput] = useState("");
  const [filenAccountPasswordInput, setFilenAccountPasswordInput] = useState("");
  const [filenAccountTwoFactorInput, setFilenAccountTwoFactorInput] = useState("");
  const [filenSignInPageOpen, setFilenSignInPageOpen] = useState(false);
  const [filenAccountPasswordVisible, setFilenAccountPasswordVisible] = useState(false);
  const [filenAccountBusy, setFilenAccountBusy] = useState(false);
  const [filenAccountError, setFilenAccountError] = useState("");
  const [filenSignInElapsedSeconds, setFilenSignInElapsedSeconds] = useState(0);
  const [filenBackupStatus, setFilenBackupStatus] = useState<FilenBackupStatus>({ ...DEFAULT_FILEN_BACKUP_STATUS });
  const [filenBackupRunning, setFilenBackupRunning] = useState(false);
  const filenBackupRunningRef = useRef(false);
  const filenRestoreBusyRef = useRef(false);
  const [filenRestorePhase, setFilenRestorePhase] = useState<"looking" | "restoring" | null>(null);
  const [filenRestorePromptOpen, setFilenRestorePromptOpen] = useState(false);
  const [showRecycleBin, setShowRecycleBin] = useState(false);
  const [recycleBinSelectedPaths, setRecycleBinSelectedPaths] = useState<string[]>([]);
  const recycleBinLongPressPathsRef = useRef(new Set<string>());
  const [recycleBinChecking, setRecycleBinChecking] = useState(false);
  const [recycleBinBusy, setRecycleBinBusy] = useState(false);
  const [recycleBinConfirm, setRecycleBinConfirm] = useState<"selected" | "all" | null>(null);
  const [recycleBinNotice, setRecycleBinNotice] = useState("");
  const [recycleBinNow, setRecycleBinNow] = useState(0);
  const [showExtensionRegistry, setShowExtensionRegistry] = useState(false);
  const [showAddExtension, setShowAddExtension] = useState(false);
  const [registryAddText, setRegistryAddText] = useState("");
  const [registryError, setRegistryError] = useState("");
  const [selectedExtensions, setSelectedExtensions] = useState<string[]>([]);
  const extensionBaseRef = useRef<string[]>([]);
  const [playerLoop, setPlayerLoop] = useState(0);
  const [playerShuffle, setPlayerShuffle] = useState(false);
  const [playerPrefsReady, setPlayerPrefsReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadPlayerPrefs().then(() => { if (!alive) return; setPlayerLoop(playerPrefs.loop); setPlayerShuffle(playerPrefs.shuffle); setPlayerPrefsReady(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (playerPrefsReady) savePlayerPrefs({ loop: playerLoop, shuffle: playerShuffle }); }, [playerPrefsReady, playerLoop, playerShuffle]);
  const [selectedVideo, setSelectedVideo] = useState<PlayerVideo | null>(null);
  const pendingExternalVideo = useSyncExternalStore(subscribeToPendingExternalVideo, getPendingExternalVideo, getPendingExternalVideo);
  const [playerInPictureInPicture, setPlayerInPictureInPicture] = useState(false);
  const [playerPipDiagnostic, setPlayerPipDiagnostic] = useState({
    lastEvent: "No PiP event recorded",
    eventTime: "—",
    windowWidth: libraryWindowDimensions.width,
    windowHeight: libraryWindowDimensions.height,
    screenWidth: screenDimensions.width,
    screenHeight: screenDimensions.height,
  });
  const playerPipEventSignalRef = useRef(false);
  const playerPipWindowSignalRef = useRef(false);
  const playerPipDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportPlayerPipSignal = useCallback((source: PiPSignalSource, active: boolean) => {
    if (Platform.OS !== "android") return;
    let eventLabel: string | null = null;
    if (source === "videoView") {
      playerPipEventSignalRef.current = active;
      eventLabel = active ? "VideoView PiP start" : "VideoView PiP stop";
    } else if (playerPipWindowSignalRef.current !== active) {
      playerPipWindowSignalRef.current = active;
      eventLabel = active ? "Window entered PiP-sized dimensions" : "Window returned to full size";
    }
    setPlayerPipDiagnostic((previous) => ({
      lastEvent: eventLabel ?? previous.lastEvent,
      eventTime: eventLabel ? currentPipDiagnosticTime() : previous.eventTime,
      windowWidth: libraryWindowDimensions.width,
      windowHeight: libraryWindowDimensions.height,
      screenWidth: screenDimensions.width,
      screenHeight: screenDimensions.height,
    }));
    if (playerPipDebounceRef.current) clearTimeout(playerPipDebounceRef.current);
    playerPipDebounceRef.current = setTimeout(() => {
      setPlayerInPictureInPicture(playerPipEventSignalRef.current || playerPipWindowSignalRef.current);
      playerPipDebounceRef.current = null;
    }, 180);
  }, [libraryWindowDimensions.height, libraryWindowDimensions.width, screenDimensions.height, screenDimensions.width]);
  const resetPlayerPipSignals = useCallback(() => {
    playerPipEventSignalRef.current = false;
    playerPipWindowSignalRef.current = false;
    if (playerPipDebounceRef.current) clearTimeout(playerPipDebounceRef.current);
    playerPipDebounceRef.current = null;
    setPlayerInPictureInPicture(false);
  }, []);
  useEffect(() => {
    const subscription = Dimensions.addEventListener("change", ({ screen }: { screen: ScaledSize }) => setScreenDimensions(screen));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    const windowArea = libraryWindowDimensions.width * libraryWindowDimensions.height;
    const screenArea = screenDimensions.width * screenDimensions.height;
    if (screenArea <= 0) return;
    const signalTimer = setTimeout(() => reportPlayerPipSignal("windowSize", windowArea < screenArea * 0.5), 0);
    return () => clearTimeout(signalTimer);
  }, [libraryWindowDimensions.height, libraryWindowDimensions.width, reportPlayerPipSignal, screenDimensions.height, screenDimensions.width]);
  useEffect(() => () => {
    if (playerPipDebounceRef.current) clearTimeout(playerPipDebounceRef.current);
  }, []);
  const [playerComponentKey, setPlayerComponentKey] = useState<string | null>(null);
  const [playerPlaylist, setPlayerPlaylist] = useState<PlayerVideo[]>([]);
  const [streamOpen, setStreamOpen] = useState(false);
  const [streamUrl, setStreamUrl] = useState("");
  const [streamError, setStreamError] = useState("");
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [onlineEntries, setOnlineEntries] = useState<OnlineEntry[] | null>(null);
  const [pendingSave, setPendingSave] = useState<OnlineEntry | null>(null);
  const onlineRef = useRef<OnlineLibraryHandle>(null);
  useEffect(() => {
    // Stays unloaded after a read failure, so that saved links are never overwritten.
    loadOnlineEntries().then(setOnlineEntries).catch(() => Alert.alert("Online Library", "Saved links could not be read."));
  }, []);
  const changeOnline = useCallback((update: (entries: OnlineEntry[]) => OnlineEntry[]) => {
    setOnlineEntries((current) => {
      if (!current) return current;
      const next = update(current);
      void saveOnlineEntries(next);
      return next;
    });
  }, []);
  const requestSave = (video: PlayerVideo, duration: number) => {
    const source = streamSources.get(video.id);
    setPendingSave({ ...source, id: newEntryId(), parentId: null, kind: "video", name: video.filename.replace(/\.(mp4|m3u8|mpd|webm|mkv|mov|m4v)$/i, ""), url: video.uri, duration });
  };
  const storeSave = (parentId: string | null) => {
    const entry = pendingSave;
    if (!entry?.url) return;
    setPendingSave(null);
    changeOnline((all) => [...all, { ...entry, parentId }]);
    const url = entry.url;
    const headers = entry.headers ?? {};
    const details = (extra: Partial<OnlineEntry>) => changeOnline((all) => all.map((item) => (item.url === url ? { ...item, ...extra } : item)));
    videoThumbnail(url, headers).then((thumbnail) => { if (thumbnail) details({ thumbnail }); }).catch(() => {});
    // A playlist's own length is not the video's size, so only single files are measured.
    if (!entry.contentType && !/\.(m3u8|mpd)([?#]|$)/i.test(url)) {
      fetch(url, { method: "HEAD", headers }).then((response) => {
        const size = Number(response.headers.get("content-length"));
        if (response.ok && size > 0) details({ size });
      }).catch(() => {});
    }
  };
  const playSaved = (entry: OnlineEntry) => {
    if (entry.url) playStream(entry.url, { headers: entry.headers, contentType: entry.contentType, pageUrl: entry.pageUrl }, entry.name);
  };
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const saving = !!pendingSave;
  useEffect(() => {
    if (!saving) return;
    const previous = ScreenOrientation.getOrientationLockAsync();
    void previous.then(() => ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)).catch(() => {});
    return () => { void previous.then((lock) => ScreenOrientation.lockAsync(lock)).catch(() => {}); };
  }, [saving]);
  const [dynamicColour, setDynamicColour] = useState(DYNAMIC_COLOUR_ENABLED);
  const toggleDynamicColour = () => {
    const next = !dynamicColour;
    setDynamicColour(next);
    DynamicColour?.setEnabled(next);
    if (next === DYNAMIC_COLOUR_ENABLED) return;
    Alert.alert("Restart to apply", "The colour changes after a restart. Other unsaved changes on this screen will be lost.", [{ text: "Later", style: "cancel" }, { text: "Restart now", onPress: () => DynamicColour?.restart() }]);
  };
  const [browserUrl, setBrowserUrl] = useState<string | null>(null);
  const [streamChecking, setStreamChecking] = useState(false);
  const browserRef = useRef<WebVideoBrowserScreenHandle>(null);
  const streamRequestRef = useRef(0);
  const playStream = useCallback((link: string, source: StreamSource, pageTitle?: string) => {
    let name = "Video";
    try {
      const parsed = new URL(link);
      name = parsed.hostname;
      name = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? "").trim() || name;
      // Playlist names such as "master" say nothing about the video, so use the site name.
      if (/^(master|index|playlist|manifest|video|stream|chunklist|prog_index)([-_.]\w+)?\.(m3u8|mpd|mp4)$/i.test(name)) name = `${parsed.hostname}.mp4`;
    } catch {}
    const title = pageTitle?.replace(/[\\/:*?"<>|\s]+/g, " ").trim().slice(0, 120);
    // The player hides the last extension, so one is added to keep dots in titles.
    if (title) name = `${title}.mp4`;
    const streamed: PlayerVideo = {
      id: `external:stream-${Date.now()}`,
      filename: name,
      uri: link,
      mediaType: "video",
      width: 0,
      height: 0,
      duration: 0,
      creationTime: 0,
      modificationTime: 0,
      albumId: "external",
      folderPath: "",
      fileSize: 0,
    };
    streamSources.clear();
    streamSources.set(streamed.id, source);
    setPlayerPlaylist([streamed]);
    setPlayerComponentKey(streamed.id);
    resetPlayerPipSignals();
    setSelectedVideo(streamed);
  }, [resetPlayerPipSignals]);
  const cancelStream = useCallback(() => {
    streamRequestRef.current += 1;
    setStreamChecking(false);
    setStreamOpen(false);
  }, []);
  const startStream = useCallback(async () => {
    const link = streamUrl.trim();
    let parsed: URL | null = null;
    try { parsed = new URL(link); } catch { parsed = null; }
    if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) { setStreamError("Enter a valid link starting with http:// or https://"); return; }
    streamRequestRef.current += 1;
    const request = streamRequestRef.current;
    setStreamChecking(true);
    const result = await inspectStreamLink(link);
    if (request !== streamRequestRef.current) return;
    setStreamChecking(false);
    setStreamOpen(false);
    if (result.direct) playStream(link, { contentType: result.contentType });
    else setBrowserUrl(link);
  }, [playStream, streamUrl]);
  const playBrowserVideo = useCallback((found: FoundVideo) => {
    const headers: Record<string, string> = { "User-Agent": found.userAgent };
    if (found.referer) headers.Referer = found.referer;
    if (found.cookie) headers.Cookie = found.cookie;
    playStream(found.url, { headers, pageUrl: found.page }, found.title);
  }, [playStream]);
  const takePendingExternalVideo = useCallback((pending: PendingExternalVideo) => {
    const externalVideo: PlayerVideo = {
      id: `external:${pending.token}`,
      filename: pending.filename,
      uri: pending.uri,
      mediaType: "video",
      width: 0,
      height: 0,
      duration: 0,
      creationTime: 0,
      modificationTime: 0,
      albumId: "external",
      folderPath: "",
      fileSize: 0,
    };
    clearPendingExternalVideo(pending.token);
    setPlayerPlaylist([externalVideo]);
    setPlayerComponentKey(externalVideo.id);
    resetPlayerPipSignals();
    setSelectedVideo(externalVideo);
  }, [resetPlayerPipSignals]);
  useEffect(() => {
    if (!pendingExternalVideo) return;
    const timer = setTimeout(() => takePendingExternalVideo(pendingExternalVideo), 0);
    return () => clearTimeout(timer);
  }, [pendingExternalVideo, takePendingExternalVideo]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [renameRequest, setRenameRequest] = useState<{ sourcePath: string; originalName: string; extension: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [batchRenameOpen, setBatchRenameOpen] = useState(false);
  const [batchRenameVideos, setBatchRenameVideos] = useState<PlayerVideo[]>([]);
  const [batchRenameName, setBatchRenameName] = useState("");
  const [batchRenameExtension, setBatchRenameExtension] = useState("");
  const [batchRenameError, setBatchRenameError] = useState("");
  const [batchRenameBusy, setBatchRenameBusy] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<PlayerVideo[]>([]);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteActiveRef = useRef(false);
  const [destinationRequest, setDestinationRequest] = useState<{ mode: "move" | "copy"; selectedCount: number; selectedParentDirs: string[] } | null>(null);
  const [transferConflict, setTransferConflict] = useState<TransferConflictState | null>(null);
  const [transferProgress, setTransferProgress] = useState<TransferProgressState | null>(null);
  const [transferCancelPending, setTransferCancelPending] = useState(false);
  const transferActiveRef = useRef(false);
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [browsePath, setBrowsePath] = useState<string | null>(null);
  const [autoEnteredSingleRoot, setAutoEnteredSingleRoot] = useState(false);
  const [draft, setDraft] = useState<LibrarySettings>(DEFAULT_SETTINGS);
  const draftRef = useRef(draft);
  const [lastFolderScanDebug, setLastFolderScanDebug] = useState<FolderScanDebug[]>([]);
  const [lastFolderTap, setLastFolderTap] = useState<{ key: string; videoCount: number; rowCount: number; rowType: string; emptyReason: string }>({ key: "", videoCount: 0, rowCount: 0, rowType: "none", emptyReason: "No folder has been opened this session." });
  const [lastPlayerTap, setLastPlayerTap] = useState<PlayerTapDiagnostic>({ zone: "none", gesture: "unrecognized", controlsBefore: true, controlsAfter: true, handlerRan: false, handler: "No player tap yet" });
  const [grantedFolders, setGrantedFolders] = useState<GrantedFolder[]>([]);
  const [fieldsOpen, setFieldsOpen] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(true);
  const videosRef = useRef<PlayerVideo[]>([]);
  const foldersRef = useRef<VideoFolder[]>([]);
  const persistedLibraryExists = useRef(false);
  const grantedFoldersRef = useRef<GrantedFolder[]>([]);
  const allFilesDirectoryMtimes = useRef<Record<string, number>>({});
  const cacheScanProfile = useRef<{ extensions: string[]; hiddenItemsIncluded: boolean }>({ extensions: [], hiddenItemsIncluded: false });
  const settingsScanSnapshot = useRef<{ extensions: string[]; showHidden: boolean } | null>(null);
  const allFilesGrantedRef = useRef(false);
  const allFilesGrantStateReady = useRef(false);
  const firstGrantScanDone = useRef(false);
  const initialScanStarted = useRef(false);
  const scanInProgress = useRef(false);
  const settingsRescanPending = useRef<{ requestPermission: boolean; message: string } | null>(null);
  const modalVisibilityKey = [showView, showSettings, showRecycleBin, showExtensionRegistry, showAddExtension, batchRenameOpen, deleteTargets.length > 0, Boolean(renameRequest), Boolean(destinationRequest), Boolean(transferConflict), Boolean(transferProgress)].join("|");

  useEffect(() => {
    if (!filenAccountBusy || !filenSignInPageOpen) return;
    const interval = setInterval(() => setFilenSignInElapsedSeconds((seconds) => seconds + 1), 1000);
    return () => clearInterval(interval);
  }, [filenAccountBusy, filenSignInPageOpen]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const timer = setTimeout(() => { void NavigationBar.setVisibilityAsync("hidden").catch(() => {}); }, 350);
    return () => clearTimeout(timer);
  }, [modalVisibilityKey]);

  useEffect(() => {
    if (Platform.OS !== "android" || selectedVideo) return;
    const timer = setTimeout(() => { void NavigationBar.setVisibilityAsync("hidden").catch(() => {}); }, 350);
    return () => clearTimeout(timer);
  }, [selectedVideo]);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const commitLibrary = useCallback((nextVideos: PlayerVideo[], nextFolders: VideoFolder[], nextGrants = grantedFoldersRef.current) => {
    const canonicalVideos = nextVideos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined }));
    const canonicalFolders = normalizeFolders(nextFolders.map((folder) => ({ ...folder, videos: folder.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined })) })));
    const canonicalGrants = nextGrants.map((grant) => ({ ...grant, videos: grant.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined })), folders: normalizeFolders(grant.folders) }));
    videosRef.current = canonicalVideos;
    foldersRef.current = canonicalFolders;
    grantedFoldersRef.current = canonicalGrants;
    setVideos(canonicalVideos);
    setFolders(canonicalFolders);
    setGrantedFolders(canonicalGrants);
    persistedLibraryExists.current = true;
    void saveCachedLibrary(canonicalVideos, canonicalFolders, canonicalGrants, allFilesDirectoryMtimes.current, cacheScanProfile.current.extensions, cacheScanProfile.current.hiddenItemsIncluded).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([loadLocalData(), loadCachedLibrary()]).then(([value, cached]) => {
      if (!active) return;
      setData(value);
      setDraft(value.settings);
      settingsScanSnapshot.current = { extensions: value.settings.extensions, showHidden: value.settings.showHidden };
      persistedLibraryExists.current = cached !== null;
      if (cached) {
        allFilesDirectoryMtimes.current = cached.allFilesDirectoryMtimes ?? {};
        cacheScanProfile.current = { extensions: cached.scannedExtensions ?? [], hiddenItemsIncluded: cached.hiddenItemsIncluded ?? false };
        const canonicalGrants = (cached.grantedFolders ?? []).map((grant) => ({ ...grant, videos: grant.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined })), folders: normalizeFolders(grant.folders) }));
        grantedFoldersRef.current = canonicalGrants;
        setGrantedFolders(canonicalGrants);
        const canonicalVideos = cached.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined }));
        const canonicalFolders = normalizeFolders(cached.folders.map((folder) => ({ ...folder, videos: folder.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined })) })));
        videosRef.current = canonicalVideos;
        foldersRef.current = canonicalFolders;
        setVideos(canonicalVideos);
        setFolders(canonicalFolders);
        void saveCachedLibrary(canonicalVideos, canonicalFolders, canonicalGrants, allFilesDirectoryMtimes.current, cacheScanProfile.current.extensions, cacheScanProfile.current.hiddenItemsIncluded).catch(() => {});
        setScanned(true);
      }
      setLoaded(true);
    }).catch(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!showSettings) return;
    let active = true;
    void Promise.all([getStoredFilenAccountEmail(), readFilenBackupStatus()]).then(([email, backupStatus]) => {
      if (!active) return;
      setFilenAccountEmail(email);
      setFilenAccountEmailLoaded(true);
      setFilenBackupStatus(backupStatus);
    }).catch(() => {
      if (!active) return;
      setFilenAccountEmail(null);
      setFilenAccountEmailLoaded(true);
      setFilenBackupStatus({ ...DEFAULT_FILEN_BACKUP_STATUS });
    });
    return () => { active = false; };
  }, [showSettings]);
  useEffect(() => {
    if (!showRecycleBin || !loaded) return;
    let active = true;
    const entriesAtOpen = data.recycleBin;
    void Promise.all(entriesAtOpen.map(async (entry) => {
      try {
        const rootInfo = await FileSystem.getInfoAsync(transferFileUri(entry.volumeRoot));
        if (!rootInfo.exists || !rootInfo.isDirectory) return { path: entry.binnedPath, exists: null as boolean | null };
        const info = await FileSystem.getInfoAsync(transferFileUri(entry.binnedPath));
        return { path: entry.binnedPath, exists: info.exists && !info.isDirectory };
      } catch {
        return { path: entry.binnedPath, exists: null as boolean | null };
      }
    })).then((checks) => {
      if (!active) return;
      const missingPaths = new Set(checks.filter((check) => check.exists === false).map((check) => check.path));
      if (missingPaths.size) {
        setData((previous) => {
          const recycleBin = previous.recycleBin.filter((entry) => !missingPaths.has(entry.binnedPath));
          if (recycleBin.length === previous.recycleBin.length) return previous;
          const next = { ...previous, recycleBin };
          void saveLocalData(next);
          return next;
        });
      }
      const verifiedPaths = new Set(entriesAtOpen.filter((entry) => !missingPaths.has(entry.binnedPath)).map((entry) => entry.binnedPath));
      setRecycleBinSelectedPaths((previous) => previous.filter((path) => verifiedPaths.has(path)));
      setRecycleBinChecking(false);
    });
    return () => { active = false; };
  }, [data.recycleBin, loaded, showRecycleBin]);
  const saveSettings = useCallback((settings: LibrarySettings) => {
    setData((previous) => {
      const next = { ...previous, settings };
      void saveLocalData(next);
      return next;
    });
  }, []);
  const closeFilenAccountPanel = () => {
    setFilenAccountPanelOpen(false);
    setFilenAccountEmailInput("");
    setFilenAccountPasswordInput("");
    setFilenAccountTwoFactorInput("");
    setFilenAccountError("");
    setFilenSignInPageOpen(false);
    setFilenAccountPasswordVisible(false);
  };
  const closeFilenSignInPage = () => {
    if (filenAccountBusy) return;
    closeFilenAccountPanel();
  };
  const closeSettingsModal = () => {
    closeFilenAccountPanel();
    setFilenAccountEmailLoaded(false);
    setShowSettings(false);
  };
  const restoreFilenSettings = async (backup: FilenSettingsBackup) => {
    if (filenBackupRunningRef.current) {
      filenRestoreBusyRef.current = false;
      setFilenRestorePromptOpen(false);
      Alert.alert("Backup in progress", "Please wait for the current backup to finish, then try restoring again.");
      return;
    }
    filenRestoreBusyRef.current = true;
    setFilenRestorePromptOpen(false);
    setFilenRestorePhase("restoring");
    try {
      const restoredSettings = mergeFilenBackupPreferences(draftRef.current, backup.preferences);
      saveSettings(restoredSettings);
      setDraft(restoredSettings);
      const status = await recordFilenBackupRestoreStatus(restoredSettings, backup.savedAt);
      if (status) {
        setFilenBackupStatus(status);
      } else {
        Alert.alert("Settings restored", "Preferences were restored, but the backup status could not be updated. Done may back them up again.");
      }
      setNotice("Settings restored from Filen backup");
    } catch {
      Alert.alert("Restore failed", "Could not restore the settings backup. Nothing was changed.");
    } finally {
      setFilenRestorePhase(null);
      filenRestoreBusyRef.current = false;
    }
  };
  const findAndPromptFilenRestore = async (silentOnFailure: boolean) => {
    if (filenRestoreBusyRef.current || filenRestorePromptOpen) return;
    filenRestoreBusyRef.current = true;
    setFilenRestorePhase("looking");
    let backup: FilenSettingsBackup | null;
    try {
      backup = await findFilenSettingsBackup();
    } catch {
      filenRestoreBusyRef.current = false;
      setFilenRestorePromptOpen(false);
      if (!silentOnFailure) Alert.alert("Restore failed", "Couldn't read the settings backup. Nothing was changed.");
      setFilenRestorePhase(null);
      return;
    }
    setFilenRestorePhase(null);
    if (!backup) {
      filenRestoreBusyRef.current = false;
      setFilenRestorePromptOpen(false);
      if (!silentOnFailure) Alert.alert("Restore from backup", "No backup found.");
      return;
    }
    filenRestoreBusyRef.current = false;
    setFilenRestorePromptOpen(true);
    Alert.alert(
      "Settings backup found",
      `A settings backup was found. Saved on ${formatFilenBackupSavedDate(backup.savedAt)}. Restore it?`,
      [
        { text: "Restore", onPress: () => { filenRestoreBusyRef.current = true; void restoreFilenSettings(backup); } },
        { text: "Skip", style: "cancel", onPress: () => { filenRestoreBusyRef.current = false; setFilenRestorePromptOpen(false); } },
      ],
      { cancelable: true, onDismiss: () => { filenRestoreBusyRef.current = false; setFilenRestorePromptOpen(false); } },
    );
  };
  const runFilenAccountSignIn = async () => {
    if (filenAccountBusy) return;
    const email = filenAccountEmailInput.trim();
    const password = filenAccountPasswordInput;
    const twoFactorCode = filenAccountTwoFactorInput.trim();
    if (!email || !password) {
      setFilenAccountError("Enter your email and password.");
      return;
    }
    const timingSession = createFilenSignInTimingSession();
    setFilenSignInElapsedSeconds(0);
    setFilenAccountBusy(true);
    setFilenAccountError("");
    let signedIn = false;
    try {
      await signInToFilenAccount(email, password, twoFactorCode, timingSession);
      setFilenAccountEmail(email);
      setFilenAccountEmailLoaded(true);
      closeFilenAccountPanel();
      signedIn = true;
    } catch (error) {
      setFilenAccountError(filenSignInErrorMessage(error));
    } finally {
      setFilenAccountEmailInput("");
      setFilenAccountPasswordInput("");
      setFilenAccountTwoFactorInput("");
      setFilenAccountPasswordVisible(false);
      setFilenAccountBusy(false);
      if (signedIn) {
        void findAndPromptFilenRestore(true).finally(() => {
          completeFilenSignInTimingSession(timingSession);
        });
      } else {
        failFilenSignInTimingSession(timingSession);
      }
    }
  };
  const runFilenAccountSignOut = async () => {
    if (filenAccountBusy || filenRestoreBusyRef.current || filenRestorePromptOpen || filenRestorePhase !== null) return;
    cancelFilenSettingsBackupQueue();
    setFilenBackupRunning(false);
    filenBackupRunningRef.current = false;
    setFilenAccountBusy(true);
    setFilenAccountError("");
    try {
      await signOutFromFilenAccount();
      await clearFilenBackupStatus().catch(() => {});
      setFilenBackupStatus({ ...DEFAULT_FILEN_BACKUP_STATUS });
      setFilenAccountEmail(null);
      setFilenAccountEmailLoaded(true);
      closeFilenAccountPanel();
    } catch {
      setFilenAccountError("Could not sign out securely. Please try again.");
    } finally {
      setFilenAccountBusy(false);
    }
  };
  const persistProgress = useCallback((item: PlayerVideo, seconds: number, _duration: number, force = false) => {
    if (isExternalVideo(item)) return;
    if (!force && Math.floor(seconds) % 5 !== 0) return;
    setData((previous) => {
      const next = { ...previous, progress: { ...previous.progress, [item.id]: seconds } };
      void saveLocalData(next);
      return next;
    });
  }, []);
  const receiveVideoMetadata = useCallback((videoId: string, metadata: VideoMetadata) => {
    if (isExternalVideo({ id: videoId })) return;
    const current = metadataByVideoIdRef.current;
    const old = current[videoId];
    if (old && old.duration === metadata.duration && old.width === metadata.width && old.height === metadata.height && old.frameRate === metadata.frameRate && old.thumbnailUri === metadata.thumbnailUri) return;
    const next = { ...current, [videoId]: metadata };
    metadataByVideoIdRef.current = next;
    setMetadataByVideoId(next);
  }, []);

  const scan = useCallback(async (requestPermission = true, startNotice?: string) => {
    if (scanInProgress.current) return;
    scanInProgress.current = true;
    setBusy(true);
    setNotice(startNotice ?? "");
    setScanProgress({ foldersScanned: 0, currentPath: "Preparing storage scan…" });
    try {
      const allFiles = await isAllFilesAccessGranted();
      setAllFilesGranted(allFiles);
      allFilesGrantedRef.current = allFiles;
      let baseVideos: PlayerVideo[] = [];
      let baseFolders: VideoFolder[] = [];
      let mediaScanError = "";
      let mediaIndexScanned = false;
      let scanHadErrors = false;
      let permission = await MediaLibrary.getPermissionsAsync(false, ["video"]);
      setVideoAccess(permission.accessPrivileges ?? (permission.granted ? "all" : "none"));
      if (allFiles) {
        const roots = await getAllFilesStorageRoots();
        const pathScan = await scanAllFilesStorage({
          roots,
          extensions: data.settings.extensions,
          includeHidden: data.settings.showHidden,
          previousDirectoryMtimes: allFilesDirectoryMtimes.current,
          onProgress: setScanProgress,
        });
        allFilesDirectoryMtimes.current = pathScan.directoryMtimes;
        if (roots.length === 0 || pathScan.errors.length > 0) scanHadErrors = true;
        baseVideos = pathScan.videos;
        baseFolders = pathScan.folders;
        if (permission.granted || permission.accessPrivileges === "limited") {
          try {
            const indexed = await scanDeviceVideos({ extensions: data.settings.extensions, includeHidden: data.settings.showHidden, requestPermission: false });
            baseVideos = mergeVideos(baseVideos, indexed.videos);
            baseFolders = mergeFolders(baseFolders, indexed.folders);
          } catch { /* Filesystem access remains the primary source when MediaStore is unavailable. */ }
        }
        if (roots.length === 0) setNotice("Android did not expose any shared-storage roots to scan.");
        else if (pathScan.errors.length) setNotice(`Some storage folders could not be read (${pathScan.errors.length}). First: ${pathScan.errors[0]}`);
      } else {
        if (permission.granted || permission.accessPrivileges === "limited" || requestPermission) {
          try {
            const indexed = await scanDeviceVideos({ extensions: data.settings.extensions, includeHidden: data.settings.showHidden, requestPermission });
            baseVideos = indexed.videos;
            baseFolders = indexed.folders;
            mediaIndexScanned = true;
          } catch (error) {
            mediaScanError = error instanceof Error ? error.message : "Android's media index could not be scanned.";
          }
        }
      }
      permission = await MediaLibrary.getPermissionsAsync(false, ["video"]);
      setVideoAccess(permission.accessPrivileges ?? (permission.granted ? "all" : "none"));
      if (mediaScanError) scanHadErrors = true;
      const refreshedGrants: GrantedFolder[] = [];
      const grantErrors: string[] = [];
      for (const grant of grantedFoldersRef.current) {
        try {
          const rescan = await chooseAndScanFolder({ directoryUri: grant.uri, extensions: data.settings.extensions, includeHidden: data.settings.showHidden, recognizeNomedia: data.settings.recognizeNomedia });
          if (rescan.error) { refreshedGrants.push(grant); grantErrors.push(`${grant.name}: ${rescan.error}`); }
          else refreshedGrants.push({ ...grant, videos: rescan.videos, folders: rescan.folders });
        } catch (error) {
          refreshedGrants.push(grant);
          grantErrors.push(`${grant.name}: ${error instanceof Error ? error.message : "Saved folder access failed."}`);
        }
      }
      if (grantErrors.length > 0) scanHadErrors = true;
      const safVideos = refreshedGrants.flatMap((grant) => grant.videos);
      const safFolders = refreshedGrants.flatMap((grant) => grant.folders);
      if (!allFiles && !mediaIndexScanned && refreshedGrants.length === 0) {
        if (mediaScanError) setNotice(`${mediaScanError} Saved library results were kept.`);
        else setNotice("No video or All files access is available. Saved library results were kept.");
        return;
      }
      if (allFiles || mediaIndexScanned || (refreshedGrants.length > 0 && grantErrors.length === 0)) {
        cacheScanProfile.current = {
          extensions: data.settings.extensions.map((item) => item.toLowerCase()),
          hiddenItemsIncluded: data.settings.showHidden,
        };
      }
      const refreshedVideos = mergeVideos(baseVideos, safVideos);
      const refreshCompleted = !scanHadErrors && (allFiles || mediaIndexScanned || refreshedGrants.length > 0);
      if (refreshCompleted) {
        const previousIdentities = new Set(videosRef.current.map(libraryVideoIdentity));
        const newlyDiscovered = refreshedVideos.filter((video) => !persistedLibraryExists.current || !previousIdentities.has(libraryVideoIdentity(video)));
        setData((previous) => {
          const marks = { ...previous.marks };
          for (const id of previous.autoNewIds) {
            if (marks[id] === "new") delete marks[id];
          }
          const autoNewIds = new Set<string>();
          for (const video of newlyDiscovered) {
            const hasPlayRecord = (previous.playedAt[video.id] ?? 0) > 0 || (previous.progress[video.id] ?? 0) > 0;
            if (!marks[video.id] && !hasPlayRecord) {
              marks[video.id] = "new";
              autoNewIds.add(video.id);
            }
          }
          const next = { ...previous, marks, autoNewIds: Array.from(autoNewIds) };
          void saveLocalData(next);
          return next;
        });
      }
      commitLibrary(refreshedVideos, mergeFolders(baseFolders, safFolders), refreshedGrants);
      if (grantErrors.length) setNotice(`Saved folder access needs attention: ${grantErrors.join("; ")}`);
      else if (mediaScanError) setNotice(`${mediaScanError} Saved granted folders were still scanned.`);
      setScanned(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not scan this device.";
      if (requestPermission) Alert.alert("Video library scan", message);
    } finally {
      scanInProgress.current = false;
      setBusy(false);
      setScanProgress(null);
    }
  }, [commitLibrary, data.settings.extensions, data.settings.recognizeNomedia, data.settings.showHidden]);

  const scanFolder = useCallback(async () => {
    setBusy(true);
    setNotice("");
    try {
      const result = await chooseAndScanFolder({
        extensions: data.settings.extensions,
        includeHidden: data.settings.showHidden,
        recognizeNomedia: data.settings.recognizeNomedia,
        onDiagnostics: setLastFolderScanDebug,
      });
      setLastFolderScanDebug(result.debug);
      if (result.debug[0]?.pickerResult === "granted" && result.debug[0]?.rootUri) {
        const uri = result.debug[0].rootUri;
        let fallbackName = uri.split("/").pop() ?? "Selected folder";
        try { fallbackName = decodeURIComponent(fallbackName); } catch { /* Use the provider's encoded label. */ }
        const name = result.folders[0]?.title ?? fallbackName;
        const nextGrants = [...grantedFoldersRef.current.filter((grant) => grant.uri !== uri), { uri, name, videos: result.videos, folders: result.folders }];
        const allGrantVideos = nextGrants.flatMap((grant) => grant.videos);
        const allGrantFolders = nextGrants.flatMap((grant) => grant.folders);
        commitLibrary(mergeVideos(videosRef.current.filter((video) => video.id !== video.uri || allGrantVideos.some((saved) => saved.id === video.id)), result.videos), mergeFolders(foldersRef.current, allGrantFolders), nextGrants);
      }
      setScanned(true);
      setCurrentFolder(null);
      setBrowsePath(null);
      if (result.error) setNotice(`Folder scan failed at ${result.debug[0]?.stage ?? "unknown stage"}: ${result.error}`);
      else if (!result.videos.length) setNotice("Folder scan completed, but no supported video files were found.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not scan the selected folder.";
      setLastFolderScanDebug([{ pickerResult: "failed", stage: "scan setup", firstError: message, folder: "(scan attempt)", entriesSeen: 0, foldersEntered: 0, filesMatched: 0, dropped: { [message]: 1 } }]);
      setNotice(`Folder scan failed: ${message}`);
    }
    finally { setBusy(false); }
  }, [commitLibrary, data.settings.extensions, data.settings.recognizeNomedia, data.settings.showHidden]);

  useEffect(() => {
    if (!loaded || initialScanStarted.current || Platform.OS === "web") return;
    initialScanStarted.current = true;
    void Promise.all([
      MediaLibrary.getPermissionsAsync(false, ["video"]),
      isAllFilesAccessGranted(),
      loadCachedLibrary(),
      AsyncStorage.getItem("all-files-access-prompted.v1"),
      AsyncStorage.getItem("all-files-access-known.v1"),
      AsyncStorage.getItem("all-files-access-first-scan.v1"),
    ]).then(([permission, broad, cached, prompted, known, firstScan]) => {
      setVideoAccess(permission.accessPrivileges ?? (permission.granted ? "all" : "none"));
      setAllFilesGranted(broad);
      allFilesGrantedRef.current = broad;
      firstGrantScanDone.current = firstScan === "1";
      allFilesGrantStateReady.current = true;
      void AsyncStorage.setItem("all-files-access-known.v1", String(broad));
      const newlyGrantedAllFiles = broad && known === "false" && !firstGrantScanDone.current;
      if (newlyGrantedAllFiles) {
        firstGrantScanDone.current = true;
        void AsyncStorage.setItem("all-files-access-first-scan.v1", "1");
      }
      if ((!cached && (broad || permission.granted || permission.accessPrivileges === "limited")) || newlyGrantedAllFiles) {
        if (!cached && broad) firstGrantScanDone.current = true;
        if (!cached && broad) void AsyncStorage.setItem("all-files-access-first-scan.v1", "1");
        void scan(false, newlyGrantedAllFiles ? "All files access was just granted. Scanning storage once…" : undefined);
      }
      if (!broad && !cached && !prompted && Platform.OS === "android" && Number(Platform.Version) >= 30) {
        void AsyncStorage.setItem("all-files-access-prompted.v1", "1");
        Alert.alert("Find videos across your storage", "Allow All files access to scan internal, SD-card and USB storage by path, including custom video extensions. You can also continue with standard Android video access.", [
          { text: "Not now", style: "cancel" },
          { text: "Open Settings", onPress: () => { void openAllFilesAccessSettings(); } },
        ]);
      }
    }).catch(() => {});
  }, [loaded, scan]);

  useEffect(() => {
    if (!loaded || Platform.OS === "web") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void isAllFilesAccessGranted().then((granted) => {
          if (!allFilesGrantStateReady.current) return;
          const wasGranted = allFilesGrantedRef.current;
          allFilesGrantedRef.current = granted;
          setAllFilesGranted(granted);
          void AsyncStorage.setItem("all-files-access-known.v1", String(granted));
          if (granted && !wasGranted && !firstGrantScanDone.current) {
            firstGrantScanDone.current = true;
            void AsyncStorage.setItem("all-files-access-first-scan.v1", "1");
            const message = "All files access was just granted. Scanning storage once…";
            if (scanInProgress.current) settingsRescanPending.current = combinePendingScan(settingsRescanPending.current, false, message);
            else void scan(false, message);
          }
        });
      }
    });
    return () => subscription.remove();
  }, [loaded, scan]);

  useEffect(() => {
    if (!loaded) return;
    const previous = settingsScanSnapshot.current;
    if (!previous) {
      settingsScanSnapshot.current = { extensions: data.settings.extensions, showHidden: data.settings.showHidden };
      return;
    }
    const currentExtensions = data.settings.extensions.map((item) => item.toLowerCase());
    const previousExtensions = new Set(previous.extensions.map((item) => item.toLowerCase()));
    const addedExtensions = currentExtensions.filter((item) => !previousExtensions.has(item));
    const uncoveredExtensions = addedExtensions.filter((item) => !cacheScanProfile.current.extensions.includes(item));
    const showHiddenWasEnabled = !previous.showHidden && data.settings.showHidden;
    const hiddenScanNeeded = showHiddenWasEnabled && scanned && !cacheScanProfile.current.hiddenItemsIncluded;
    settingsScanSnapshot.current = { extensions: data.settings.extensions, showHidden: data.settings.showHidden };

    if (uncoveredExtensions.length || hiddenScanNeeded) {
      const requestPermission = uncoveredExtensions.length > 0;
      const message = uncoveredExtensions.length
        ? `Rescanning because the saved library has no coverage for: ${uncoveredExtensions.map((item) => `.${item}`).join(", ")}.`
        : "Show hidden was enabled, so scanning once because the saved library skipped hidden items.";
      if (scanInProgress.current) settingsRescanPending.current = combinePendingScan(settingsRescanPending.current, requestPermission, message);
      else void scan(requestPermission, message);
    }
  }, [data.settings.extensions, data.settings.showHidden, loaded, scan, scanned]);

  useEffect(() => {
    if (busy || !settingsRescanPending.current) return;
    const pending = settingsRescanPending.current;
    settingsRescanPending.current = null;
    void scan(pending.requestPermission, pending.message);
  }, [busy, scan]);

  const sortedVideos = useMemo(() => {
    const enrichedVideos = videos.map((video) => {
      const metadata = metadataByVideoId[video.id];
      return metadata ? { ...video, ...metadata } : video;
    });
    const accepted = new Set(data.settings.extensions.map((item) => item.toLowerCase()));
    const matching = enrichedVideos.filter((video) => {
      if (!accepted.has(extensionOf(video.filename).toLowerCase())) return false;
      if (data.settings.showHidden) return true;
      const pathParts = `${video.filename}/${video.folderPath ?? ""}`.replace(/\\/g, "/").split("/");
      return !pathParts.some((part) => part.startsWith(".") && part !== "." && part !== "..");
    });
    const sorted = sortVideos(matching, data.settings.sort, data.settings.ascending, data.playedAt);
    return data.settings.sort === "status" ? sorted.sort((a, b) => {
      const rank = (id: string) => data.marks[id] === "new" ? 0 : data.marks[id] === "finished" ? 2 : data.playedAt[id] ? 1 : 0;
      const delta = rank(a.id) - rank(b.id);
      return data.settings.ascending ? delta : -delta;
    }) : sorted;
  }, [data.marks, data.playedAt, data.settings.ascending, data.settings.extensions, data.settings.showHidden, data.settings.sort, metadataByVideoId, videos]);
  const playHistoryVideos = useMemo(() => new Map(videos.map((video) => {
    const metadata = metadataByVideoId[video.id];
    return [video.id, metadata ? { ...video, ...metadata } : video] as const;
  })), [metadataByVideoId, videos]);
  const folderFinishCounts = useMemo(() => {
    const counts = new Map<string, FolderVideoFinishCount>();
    const finishedHistory = { playedAt: data.playedAt, progress: data.progress, marks: data.marks };
    const getCount = (key: string) => {
      let count = counts.get(key);
      if (!count) {
        count = { directTotal: 0, directFinished: 0, subtreeTotal: 0, subtreeFinished: 0 };
        counts.set(key, count);
      }
      return count;
    };
    for (const video of sortedVideos) {
      const key = videoFolderKey(video);
      const finished = isPlayHistoryVideoFinished(playHistoryVideos.get(video.id) ?? video, finishedHistory);
      const direct = getCount(key);
      direct.directTotal += 1;
      if (finished) direct.directFinished += 1;
      if (!key.startsWith("/")) {
        direct.subtreeTotal += 1;
        if (finished) direct.subtreeFinished += 1;
        continue;
      }
      let ancestor = key;
      while (ancestor && ancestor !== "/") {
        const subtree = getCount(ancestor);
        subtree.subtreeTotal += 1;
        if (finished) subtree.subtreeFinished += 1;
        const separator = ancestor.lastIndexOf("/");
        if (separator <= 0) break;
        ancestor = ancestor.slice(0, separator);
      }
    }
    return counts;
  }, [data.marks, data.playedAt, data.progress, playHistoryVideos, sortedVideos]);
  const lastPlayedUnfinishedVideoId = findLastPlayedUnfinishedVideoId(playHistoryVideos, data);
  const current = currentFolder === null ? undefined : folders.find((folder) => folderEntryKey(folder) === currentFolder);
  const visibleVideoIds = useMemo(() => new Set(sortedVideos.map((video) => video.id)), [sortedVideos]);
  const sortFolderRows = useCallback((rows: VideoFolder[]) => rows.slice().sort((a, b) => {
    const values = (folder: VideoFolder) => {
      const timestamps = folder.videos.map((v) => data.playedAt[v.id] ?? 0);
      switch (data.settings.sort) {
        case "title": return folder.title;
        case "date": return Math.max(0, ...folder.videos.map((v) => v.creationTime));
        case "played": return Math.max(0, ...timestamps);
        case "status": return Math.max(0, ...folder.videos.map((v) => data.lastPlayedByFolder[v.albumId ?? "device"] === v.id ? 3 : !data.playedAt[v.id] && data.marks[v.id] !== "finished" ? 2 : data.marks[v.id] === "finished" ? 1 : 0));
        case "size": return folder.videos.reduce((sum, v) => sum + (v.fileSize ?? 0), 0);
        case "length": return Math.max(0, ...folder.videos.map((v) => v.duration));
        case "resolution": return Math.max(0, ...folder.videos.map((v) => v.width * v.height));
        case "frameRate": return Math.max(0, ...folder.videos.map((v) => v.frameRate ?? 0));
        case "path": return folder.path ?? folder.id;
        case "type": return extensionOf(folder.videos[0]?.filename ?? folder.title);
      }
    };
    const av = values(a), bv = values(b);
    const cmp = typeof av === "string" && typeof bv === "string" ? av.localeCompare(bv, undefined, { sensitivity: "base" }) : Number(av) - Number(bv);
    return data.settings.ascending ? cmp : -cmp;
  }), [data.lastPlayedByFolder, data.marks, data.playedAt, data.settings.ascending, data.settings.sort]);
  const visibleFolders = useMemo(() => sortFolderRows(folders
    .map((folder) => ({ ...folder, id: folderEntryKey(folder), videos: folder.videos.filter((video) => visibleVideoIds.has(video.id)) }))
    .filter((folder) => folder.videos.length > 0 && (data.settings.showHidden || !folder.title.startsWith(".")))), [data.settings.showHidden, folders, sortFolderRows, visibleVideoIds]);
  const folderVideos = useMemo(() => currentFolder === null ? sortedVideos : sortedVideos.filter((video) => videoFolderKey(video) === currentFolder), [currentFolder, sortedVideos]);
  const currentFolderHistoryLookup = useMemo(() => new Map(folderVideos.map((video) => [video.id, playHistoryVideos.get(video.id) ?? video] as const)), [folderVideos, playHistoryVideos]);
  const lastPlayedUnfinishedInCurrentFolder = currentFolder !== null ? findLastPlayedUnfinishedVideoId(currentFolderHistoryLookup, data) : undefined;
  const openedChildFolders = useMemo(() => {
    if (currentFolder === null) return [];
    const prefix = `${currentFolder.replace(/\/$/, "")}/`;
    return visibleFolders.filter((folder) => {
      const path = folderEntryKey(folder);
      return path.startsWith(prefix) && !path.slice(prefix.length).includes("/");
    });
  }, [currentFolder, visibleFolders]);
  const rawFolderVideoCount = currentFolder === null ? 0 : videos.filter((video) => videoFolderKey(video) === currentFolder).length;
  const folderEmptyReason = rawFolderVideoCount === 0
    ? "No cached video has this canonical folder key."
    : "Videos with this key are in the cache but excluded by the current extension or hidden-item filters.";
  const openFolder = (folder: VideoFolder) => {
    const key = folderEntryKey(folder);
    const rawCount = videos.filter((video) => videoFolderKey(video) === key).length;
    const visibleCount = sortedVideos.filter((video) => videoFolderKey(video) === key).length;
    const prefix = `${key.replace(/\/$/, "")}/`;
    const childCount = visibleFolders.filter((candidate) => {
      const path = folderEntryKey(candidate);
      return path.startsWith(prefix) && !path.slice(prefix.length).includes("/");
    }).length;
    const rowCount = visibleCount + childCount;
    setLastFolderTap({ key, videoCount: visibleCount, rowCount, rowType: visibleCount && childCount ? "videos and child folders" : childCount ? "folders" : "videos", emptyReason: rowCount ? "none" : rawCount ? "Cached videos are excluded by current filters." : "No cached videos or immediate child folders have this canonical folder key." });
    setCurrentFolder(key);
  };
  const storageRoots = useMemo(() => {
    const roots = new Map<string, { label: string; videos: PlayerVideo[] }>();
    for (const video of sortedVideos) {
      const path = video.folderPath;
      if (!path) continue;
      const normalized = path.replace(/\\/g, "/");
      let rootPath = "", label = "";
      if (/^\/storage\/emulated\/0(?:\/|$)/.test(normalized)) { rootPath = "/storage/emulated/0"; label = "Internal storage"; }
      else {
        const match = normalized.match(/^\/storage\/([^/]+)(?:\/|$)/);
        if (!match || match[1] === "self") continue;
        rootPath = `/storage/${match[1]}`;
        label = match[1];
      }
      const entry = roots.get(rootPath) ?? { label, videos: [] };
      entry.videos.push(video); roots.set(rootPath, entry);
    }
    return Array.from(roots.entries()).map(([path, root]) => ({ id: `storage:${path}`, title: root.label, path, storageLabel: root.label, videos: root.videos }));
  }, [sortedVideos]);
  const browseChildren = useMemo(() => {
    if (!browsePath) return [];
    const prefix = `${browsePath.replace(/\/$/, "")}/`;
    const children = new Map<string, PlayerVideo[]>();
    for (const video of sortedVideos) {
      const path = video.folderPath;
      if (!path || !path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const segment = rest.split("/")[0];
      if (!segment || (!data.settings.showHidden && segment.startsWith("."))) continue;
      const childPath = `${prefix}${segment}`;
      const group = children.get(childPath) ?? [];
      group.push(video); children.set(childPath, group);
    }
    return Array.from(children.entries()).map(([path, items]) => ({ id: `dir:${path}`, title: path.split("/").pop() ?? path, path, videos: items }));
  }, [browsePath, data.settings.showHidden, sortedVideos]);
  const directBrowseVideos = useMemo(() => browsePath ? sortedVideos.filter((video) => video.folderPath === browsePath) : [], [browsePath, sortedVideos]);
  const browseHistoryVideos = useMemo(() => {
    if (!browsePath) return [];
    const directoryPath = canonicalFolderKey(browsePath).replace(/\/+$/, "");
    const prefix = `${directoryPath}/`;
    return sortedVideos.filter((video) => {
      const videoPath = videoFolderKey(video);
      return videoPath === directoryPath || videoPath.startsWith(prefix);
    });
  }, [browsePath, sortedVideos]);
  const browseHistoryLookup = useMemo(() => new Map(browseHistoryVideos.map((video) => [video.id, playHistoryVideos.get(video.id) ?? video] as const)), [browseHistoryVideos, playHistoryVideos]);
  const lastPlayedUnfinishedInBrowse = browsePath ? findLastPlayedUnfinishedVideoId(browseHistoryLookup, data) : undefined;
  const folderMode = data.settings.mode === "folders";
  const visiblePlaybackVideos = folderMode && browsePath ? directBrowseVideos : folderVideos;
  const folderView = currentFolder === null && (data.settings.mode === "all" || folderMode && !browsePath);
  useEffect(() => { if (!folderMode || browsePath || autoEnteredSingleRoot || storageRoots.length !== 1) return; const timer = setTimeout(() => { setBrowsePath(storageRoots[0].path ?? null); setAutoEnteredSingleRoot(true); }, 0); return () => clearTimeout(timer); }, [autoEnteredSingleRoot, browsePath, folderMode, storageRoots]);
  const screenTitle = folderMode ? (browsePath ? storageRoots.find((root) => root.path === browsePath)?.title ?? browsePath.split("/").pop() : "Folders") : current ? current.title : currentFolder !== null ? "Folder" : data.settings.mode === "files" ? "Videos" : "Folders";
  const goBackFolders = useCallback(() => {
    if (!folderMode || !browsePath) return false;
    const rootMatch = browsePath.match(/^\/storage\/emulated\/0|^\/storage\/[^/]+/);
    const rootPath = rootMatch?.[0] ?? browsePath;
    if (browsePath === rootPath) {
      setBrowsePath(null);
      setAutoEnteredSingleRoot(true);
    } else {
      setBrowsePath(browsePath.slice(0, browsePath.lastIndexOf("/")));
    }
    return true;
  }, [browsePath, folderMode]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (showRecycleBin) {
        if (recycleBinConfirm) setRecycleBinConfirm(null);
        else setShowRecycleBin(false);
        return true;
      }
      if (browserUrl) {
        browserRef.current?.handleBack();
        return true;
      }
      if (onlineOpen) {
        onlineRef.current?.handleBack();
        return true;
      }
      return goBackFolders();
    });
    return () => subscription.remove();
  }, [browserUrl, onlineOpen, goBackFolders, recycleBinConfirm, showRecycleBin]);

  const sortDiagnostics = useMemo(() => {
    const items: { label: string; value: string }[] = folderMode
      ? (browsePath ? sortFolderRows(browseChildren) : sortFolderRows(storageRoots)).map((f) => ({ label: f.title, value: `${f.title} · ${f.videos.length} videos · ${f.videos.reduce((n, v) => n + (v.fileSize ?? 0), 0)} bytes` }))
      : (currentFolder !== null ? folderVideos : folderView ? visibleFolders : sortedVideos).slice(0, 3).map((v) => { const video = v as PlayerVideo; return { label: video.filename ?? (v as VideoFolder).title, value: String(video[data.settings.sort as keyof PlayerVideo] ?? video.filename ?? (v as VideoFolder).title) }; });
    return { items: items.slice(0, 3), text: items.slice(0, 3).map((x) => `${x.label}: ${x.value}`).join(" | ") || "(no items)" };
  }, [browseChildren, browsePath, currentFolder, data.settings.sort, folderMode, folderVideos, folderView, sortFolderRows, sortedVideos, storageRoots, visibleFolders]);
  const markPlayed = useCallback((video: PlayerVideo) => {
    if (isExternalVideo(video)) return;
    setData((previous) => {
      const folderId = video.albumId ?? "device";
      const marks = { ...previous.marks };
      if (marks[video.id] === "finished" || marks[video.id] === "new") delete marks[video.id];
      const next = { ...previous, marks, autoNewIds: previous.autoNewIds.filter((id) => id !== video.id), playedAt: { ...previous.playedAt, [video.id]: Date.now() }, lastPlayedByFolder: { ...previous.lastPlayedByFolder, [folderId]: video.id } };
      void saveLocalData(next);
      return next;
    });
  }, []);
  const closePlayer = useCallback(() => {
    if (!selectedVideo) return;
    const external = isExternalVideo(selectedVideo);
    if (external) {
      const token = Number(selectedVideo.id.slice("external:".length));
      if (Number.isInteger(token)) clearPendingExternalVideo(token);
    }
    void ScreenOrientation.unlockAsync().catch(() => {});
    setSelectedVideo(null);
    setPlayerComponentKey(null);
    resetPlayerPipSignals();
    if (external && !isStreamVideo(selectedVideo)) setTimeout(() => BackHandler.exitApp(), 0);
  }, [resetPlayerPipSignals, selectedVideo]);
  const selectPlayerVideo = useCallback((next: PlayerVideo) => {
    if (Platform.OS !== "android" || !playerInPictureInPicture) setPlayerComponentKey(next.id);
    setSelectedVideo(next);
  }, [playerInPictureInPicture, setPlayerComponentKey]);
  const toggleSelection = (video: PlayerVideo) => setSelectedIds((current) => current.includes(video.id) ? current.filter((id) => id !== video.id) : [...current, video.id]);
  const markSelected = (mark: MarkState | null) => {
    setData((previous) => {
      const marks = { ...previous.marks };
      const playedAt = { ...previous.playedAt };
      const lastPlayedByFolder = { ...previous.lastPlayedByFolder };
      const autoNewIds = previous.autoNewIds.filter((id) => !selectedIds.includes(id));
      const now = Date.now();
      for (const id of selectedIds) {
        if (mark) marks[id] = mark; else delete marks[id];
        if (mark === "lastPlayed") {
          const item = folderVideos.find((video) => video.id === id);
          if (item) { playedAt[id] = now; lastPlayedByFolder[item.albumId ?? "device"] = item.id; }
        }
      }
      const next = { ...previous, marks, autoNewIds, playedAt, lastPlayedByFolder };
      void saveLocalData(next);
      return next;
    });
    setSelectedIds([]);
  };
  const selectedVideos = () => videos.filter((video) => selectedIds.includes(video.id));
  const selectedVideosInSelectionOrder = () => selectedIds.flatMap((id) => {
    const video = videos.find((item) => item.id === id);
    return video ? [video] : [];
  });
  const canBatchRenameVideo = (video: PlayerVideo) => {
    const path = realVideoPath(video);
    return Boolean(path && path.startsWith("/"));
  };
  const batchRenameNameValue = batchRenameName.trim();
  const batchRenameExtensionInputValue = batchRenameExtension.trim();
  const batchRenameExtensionValue = batchRenameExtensionInputValue.startsWith(".") ? batchRenameExtensionInputValue.slice(1) : batchRenameExtensionInputValue;
  const batchRenameRows = batchRenameVideos.map((video, index) => {
    const finalDot = video.filename.lastIndexOf(".");
    const hasOwnExtension = finalDot > 0 && finalDot < video.filename.length - 1;
    const ownBaseName = hasOwnExtension ? video.filename.slice(0, finalDot) : video.filename;
    const ownExtension = hasOwnExtension ? video.filename.slice(finalDot + 1) : "";
    const path = realVideoPath(video);
    const canRename = canBatchRenameVideo(video);
    const sourcePath = canRename && path ? canonicalFolderKey(path) : null;
    const baseName = batchRenameNameValue ? `${batchRenameNameValue} (${index + 1})` : ownBaseName;
    const extension = batchRenameExtensionValue || ownExtension;
    const previewName = canRename ? extension ? `${baseName}.${extension}` : baseName : video.filename;
    const targetPath = sourcePath ? `${sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1)}${previewName}` : null;
    return { video, canRename, sourcePath, targetName: previewName, targetPath, previewName };
  });
  const batchRenameSkippedCount = batchRenameRows.filter((row) => !row.canRename).length;
  const batchRenameExtensionIsValid = /^[A-Za-z0-9]{1,10}$/.test(batchRenameExtensionValue);
  const batchRenameShowExtensionHint = Boolean(batchRenameExtensionValue && batchRenameExtensionIsValid && !data.settings.extensions.some((extension) => extension.toLowerCase() === batchRenameExtensionValue.toLowerCase()));
  const openDestinationBrowser = (mode: "move" | "copy") => {
    const selected = selectedVideos();
    const selectedParentDirs = selected.flatMap((video) => {
      const path = realVideoPath(video);
      if (!path) return [];
      const normalized = path.replace(/\\+$/, "");
      const separator = normalized.lastIndexOf("/");
      return separator < 0 ? [] : [normalized.slice(0, separator) || "/"];
    });
    setDestinationRequest({ mode, selectedCount: selected.length, selectedParentDirs });
  };
  const carryLibraryEntryChanges = async (completed: { source: string; destination: string }[], repointLastPlayedByFolder = false) => {
    let nextVideos = [...videosRef.current];
    let nextFolders = foldersRef.current.map((folder) => ({ ...folder, videos: [...folder.videos] }));
    const historyMoves: { sourceId: string; destinationId: string; alternateSourceIds?: string[]; repointLastPlayedByFolder?: boolean }[] = [];
    const nextMetadata = { ...metadataByVideoIdRef.current };
    const pathKey = (video: PlayerVideo) => {
      const path = realVideoPath(video) ?? (video.id.startsWith("/") ? video.id : undefined);
      return path ? canonicalFolderKey(path) : undefined;
    };

    for (const item of completed) {
      const sourceId = canonicalFolderKey(item.source);
      const destinationId = canonicalFolderKey(item.destination);
      if (!sourceId || !destinationId || sourceId === destinationId) continue;

      const allCurrentVideos = [...nextVideos, ...nextFolders.flatMap((folder) => folder.videos)];
      const sourceVideo = allCurrentVideos.find((video) => pathKey(video) === sourceId);
      const obsoleteVideos = allCurrentVideos.filter((video) => pathKey(video) === sourceId || pathKey(video) === destinationId);
      const alternateSourceIds = sourceVideo && sourceVideo.id !== sourceId ? [sourceVideo.id] : undefined;
      historyMoves.push({ sourceId, destinationId, alternateSourceIds, repointLastPlayedByFolder });
      for (const obsolete of obsoleteVideos) delete nextMetadata[obsolete.id];

      nextVideos = nextVideos.filter((video) => pathKey(video) !== sourceId && pathKey(video) !== destinationId);
      nextFolders = nextFolders
        .map((folder) => ({ ...folder, videos: folder.videos.filter((video) => pathKey(video) !== sourceId && pathKey(video) !== destinationId) }))
        .filter((folder) => folder.videos.length > 0);

      if (!sourceVideo) continue;
      const sourceMetadata = metadataByVideoIdRef.current[sourceVideo.id];
      const movedMetadata = sourceMetadata ? { ...sourceMetadata, thumbnailUri: null } : undefined;
      const lastSlash = destinationId.lastIndexOf("/");
      const parentPath = lastSlash > 0 ? destinationId.slice(0, lastSlash) : "/";
      const filename = destinationId.slice(lastSlash + 1);
      const movedVideo: PlayerVideo = {
        ...sourceVideo,
        ...(movedMetadata ?? {}),
        id: destinationId,
        filename,
        uri: transferFileUri(destinationId),
        albumId: parentPath,
        folderPath: parentPath,
        thumbnailUri: null,
      };
      nextVideos.push(movedVideo);
      if (movedMetadata) nextMetadata[destinationId] = movedMetadata;

      const folderIndex = nextFolders.findIndex((folder) => folderEntryKey(folder) === parentPath);
      if (folderIndex >= 0) {
        const currentFolder = nextFolders[folderIndex];
        nextFolders[folderIndex] = { ...currentFolder, videos: [...currentFolder.videos, movedVideo] };
      } else {
        nextFolders.push({
          id: parentPath,
          title: parentPath.split("/").pop() || "Storage",
          path: parentPath,
          storageLabel: parentPath === "/storage/emulated/0" ? "Internal storage" : undefined,
          videos: [movedVideo],
        });
      }
    }

    if (!historyMoves.length) return;
    const nextData = moveVideoHistoryEntries(data, historyMoves);
    const canonicalVideos = nextVideos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined }));
    const canonicalFolders = normalizeFolders(nextFolders.map((folder) => ({
      ...folder,
      videos: folder.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined })),
    })));
    await Promise.all([
      saveLocalData(nextData),
      saveCachedLibrary(canonicalVideos, canonicalFolders, grantedFoldersRef.current, allFilesDirectoryMtimes.current, cacheScanProfile.current.extensions, cacheScanProfile.current.hiddenItemsIncluded),
    ]);
    videosRef.current = canonicalVideos;
    foldersRef.current = canonicalFolders;
    metadataByVideoIdRef.current = nextMetadata;
    persistedLibraryExists.current = true;
    setVideos(canonicalVideos);
    setFolders(canonicalFolders);
    setData(nextData);
    setMetadataByVideoId(nextMetadata);
  };
  const executeNativeTransfer = async (task: TransferConflictState, conflictPolicy: TransferConflictPolicy) => {
    const operationId = createTransferOperationId();
    setTransferCancelPending(false);
    setTransferProgress({ operationId, mode: task.mode, unsupportedCount: task.unsupportedCount, currentName: "", fileIndex: 0, fileCount: task.sources.length, bytesDone: 0, bytesTotal: 0 });
    let removeProgressListener = () => {};
    try {
      removeProgressListener = addTransferProgressListener((event) => {
        if (event.operationId !== operationId) return;
        setTransferProgress({ ...event, mode: task.mode, unsupportedCount: task.unsupportedCount });
      });
      const result = await transferEntries(operationId, task.sources, task.destinationPath, task.mode, conflictPolicy);
      if (task.mode === "move" && result.done.length > 0) await carryLibraryEntryChanges(result.done);
      const relevantFailures = result.failed.filter((failure) => !(result.cancelled && failure.error === "transfer_cancelled"));
      let summary: string;
      if (result.cancelled) {
        summary = `Cancelled after ${result.done.length} ${result.done.length === 1 ? "video" : "videos"}`;
      } else if (result.error) {
        summary = result.error === "not_enough_space" ? "Not enough space on the destination" : result.error === "busy" ? "Another transfer is already running" : "Couldn't finish the transfer";
        if (result.error !== "not_enough_space" && result.error !== "busy" && relevantFailures[0]?.error) summary += ` (${relevantFailures[0].error})`;
      } else {
        summary = `${task.mode === "move" ? "Moved" : "Copied"} ${result.done.length} ${result.done.length === 1 ? "video" : "videos"}`;
        if (result.skipped.length) summary += `, ${result.skipped.length} skipped`;
      }
      if (result.cancelled && result.skipped.length) summary += `, ${result.skipped.length} skipped`;
      if (relevantFailures.length) summary += `, ${relevantFailures.length} failed`;
      if (!result.error && relevantFailures[0]?.error) summary += ` (${relevantFailures[0].error})`;
      if (task.unsupportedCount) summary += `, ${task.unsupportedCount} not supported`;
      setTransferProgress(null);
      transferActiveRef.current = false;
      setNotice(summary);
      if (result.done.length > 0) {
        setSelectedIds([]);
        await scan(false, summary);
        setNotice(summary);
      }
    } catch (error) {
      setTransferProgress(null);
      transferActiveRef.current = false;
      setNotice(`Couldn't finish the transfer${error instanceof Error ? ` (${error.message})` : ""}`);
    } finally {
      removeProgressListener();
      setTransferProgress(null);
      setTransferCancelPending(false);
      setTransferConflict(null);
      transferActiveRef.current = false;
    }
  };
  const beginDestinationTransfer = async (mode: TransferMode, destinationPath: string) => {
    if (transferActiveRef.current) return;
    const selected = selectedVideos();
    const sources: string[] = [];
    let unsupportedCount = 0;
    for (const video of selected) {
      const path = realVideoPath(video);
      if (path && path.startsWith("/") && video.uri.startsWith("file://") && video.folderPath) sources.push(path);
      else unsupportedCount += 1;
    }
    if (!sources.length) {
      setNotice("These videos can't be moved or copied here");
      return;
    }
    transferActiveRef.current = true;
    const task: TransferConflictState = { mode, sources, destinationPath, unsupportedCount, conflictCount: 0 };
    try {
      const conflicts = await checkConflicts(sources, destinationPath);
      if (conflicts.length) {
        setTransferConflict({ ...task, conflictCount: conflicts.length });
        return;
      }
      void executeNativeTransfer(task, "keepBoth");
    } catch {
      void executeNativeTransfer(task, "keepBoth");
    }
  };
  const resolveTransferConflict = (conflictPolicy: TransferConflictPolicy) => {
    const task = transferConflict;
    setTransferConflict(null);
    if (task) void executeNativeTransfer(task, conflictPolicy);
  };
  const cancelTransferConflict = () => {
    setTransferConflict(null);
    transferActiveRef.current = false;
  };
  const openDeleteConfirmation = () => {
    if (deleteActiveRef.current || transferActiveRef.current) return;
    const selected = selectedVideos();
    if (selected.length) setDeleteTargets(selected);
  };
  const closeDeleteConfirmation = () => {
    if (deleteBusy) return;
    setDeleteTargets([]);
  };
  const performDelete = async () => {
    if (!deleteTargets.length || deleteActiveRef.current || transferActiveRef.current) return;
    deleteActiveRef.current = true;
    setDeleteBusy(true);
    const deletedIds = new Set<string>();
    const deletedPaths = new Set<string>();
    const failedIds = new Set<string>();
    const binnedEntries: RecycleBinEntry[] = [];
    const recycleEnabled = data.settings.recycleBin;
    try {
      const nativeItems = deleteTargets.filter((video) => nativePathForVideo(video) !== undefined);
      if (recycleEnabled && nativeItems.length) {
        const groups = new Map<string, Map<string, PlayerVideo[]>>();
        const roots = await getAllFilesStorageRoots();
        for (const video of nativeItems) {
          const sourcePath = nativePathForVideo(video)!;
          const volumeRoot = storageVolumeRootForPath(sourcePath, roots);
          if (!volumeRoot) {
            failedIds.add(video.id);
            continue;
          }
          const group = groups.get(volumeRoot) ?? new Map<string, PlayerVideo[]>();
          const itemsForPath = group.get(sourcePath) ?? [];
          itemsForPath.push(video);
          group.set(sourcePath, itemsForPath);
          groups.set(volumeRoot, group);
        }
        transferActiveRef.current = groups.size > 0;
        for (const [volumeRoot, itemsByPath] of groups) {
          const sources = Array.from(itemsByPath.keys());
          let recyclePath: string;
          try {
            const requestedPath = `${volumeRoot.replace(/\/$/, "")}/${RECYCLE_BIN_DIRECTORY_NAME}`;
            const created = await createFolder(volumeRoot, RECYCLE_BIN_DIRECTORY_NAME);
            if (!created.success && created.error !== "exists") throw new Error("Could not create the recycle bin folder");
            recyclePath = canonicalFolderKey(created.success ? created.path : requestedPath);
            const directoryInfo = await FileSystem.getInfoAsync(transferFileUri(recyclePath));
            if (!directoryInfo.exists || !directoryInfo.isDirectory) throw new Error("The recycle bin path is not a folder");
            await FileSystem.writeAsStringAsync(transferFileUri(`${recyclePath}/.nomedia`), "", { encoding: FileSystem.EncodingType.UTF8 });
          } catch {
            for (const items of itemsByPath.values()) for (const video of items) failedIds.add(video.id);
            continue;
          }

          const operationId = createTransferOperationId();
          let removeProgressListener = () => {};
          try {
            setTransferCancelPending(false);
            removeProgressListener = addTransferProgressListener((event) => {
              if (event.operationId !== operationId || !event.copyFallback) return;
              setTransferProgress({ ...event, mode: "move", unsupportedCount: 0 });
            });
            const result = await transferEntries(operationId, sources, recyclePath, "move", "keepBoth");
            const movedBySource = new Map(result.done.map((item) => [canonicalFolderKey(item.source), canonicalFolderKey(item.destination)]));
            for (const [sourcePath, items] of itemsByPath) {
              const binnedPath = movedBySource.get(sourcePath);
              if (!binnedPath) {
                for (const video of items) failedIds.add(video.id);
                continue;
              }
              deletedPaths.add(sourcePath);
              for (const video of items) {
                deletedIds.add(video.id);
                let size = video.fileSize ?? 0;
                try {
                  const fileInfo = await FileSystem.getInfoAsync(transferFileUri(binnedPath));
                  if (fileInfo.exists && typeof fileInfo.size === "number") size = fileInfo.size;
                } catch { /* Preserve the library's known size if the moved file cannot be statted. */ }
                const originalPath = nativePathForVideo(video) ?? sourcePath;
                binnedEntries.push({
                  id: video.id,
                  binnedPath,
                  originalPath,
                  originalName: video.filename,
                  size,
                  deletedAt: getRecycleBinDeletedAt(),
                  volumeRoot,
                  history: {
                    progress: data.progress[video.id] ?? data.progress[originalPath],
                    playedAt: data.playedAt[video.id] ?? data.playedAt[originalPath],
                    mark: data.marks[video.id] ?? data.marks[originalPath],
                    automaticNew: data.autoNewIds.includes(video.id) || data.autoNewIds.includes(originalPath),
                  },
                });
              }
            }
          } catch {
            for (const items of itemsByPath.values()) for (const video of items) failedIds.add(video.id);
          } finally {
            removeProgressListener();
            setTransferProgress(null);
            setTransferCancelPending(false);
          }
        }
      } else if (!recycleEnabled) {
        const nativePaths = Array.from(new Set(nativeItems.map((video) => nativePathForVideo(video)!)));
        if (nativePaths.length) {
          try {
            const result = await deleteEntries(nativePaths);
            const removedPaths = new Set(result.deleted.map(canonicalFolderKey));
            for (const video of nativeItems) {
              const path = nativePathForVideo(video)!;
              if (removedPaths.has(path)) { deletedIds.add(video.id); deletedPaths.add(path); }
              else failedIds.add(video.id);
            }
          } catch {
            for (const video of nativeItems) failedIds.add(video.id);
          }
        }
      }

      const fallbackItems = deleteTargets.filter((video) => nativePathForVideo(video) === undefined);
      const safItems = fallbackItems.filter((video) => video.id === video.uri);
      const mediaItems = fallbackItems.filter((video) => video.id !== video.uri);
      for (const video of safItems) {
        try {
          await FileSystem.StorageAccessFramework.deleteAsync(video.uri);
          deletedIds.add(video.id);
          const path = realVideoPath(video);
          if (path) deletedPaths.add(canonicalFolderKey(path));
        } catch {
          failedIds.add(video.id);
        }
      }
      if (mediaItems.length) {
        try {
          const removed = await MediaLibrary.deleteAssetsAsync(mediaItems.map((video) => video.id));
          for (const video of mediaItems) {
            if (removed) {
              deletedIds.add(video.id);
              const path = realVideoPath(video);
              if (path) deletedPaths.add(canonicalFolderKey(path));
            } else failedIds.add(video.id);
          }
        } catch {
          for (const video of mediaItems) failedIds.add(video.id);
        }
      }

      const wasDeleted = (video: PlayerVideo) => {
        if (deletedIds.has(video.id)) return true;
        const path = realVideoPath(video);
        return Boolean(path && deletedPaths.has(canonicalFolderKey(path)));
      };
      const successfulTargets = deleteTargets.filter(wasDeleted);
      const failedSelectionIds = deleteTargets.filter((video) => failedIds.has(video.id) && !wasDeleted(video)).map((video) => video.id);
      if (successfulTargets.length) {
        const allCachedVideos = [
          ...videosRef.current,
          ...foldersRef.current.flatMap((folder) => folder.videos),
          ...grantedFoldersRef.current.flatMap((grant) => grant.videos),
          ...grantedFoldersRef.current.flatMap((grant) => grant.folders.flatMap((folder) => folder.videos)),
        ];
        const removedRecords = new Map(allCachedVideos.filter(wasDeleted).map((video) => [video.id, video]));
        for (const video of successfulTargets) removedRecords.set(video.id, video);
        const historyIds = new Set<string>();
        for (const video of removedRecords.values()) {
          historyIds.add(video.id);
          const path = realVideoPath(video);
          if (path) historyIds.add(canonicalFolderKey(path));
        }
        const dataWithRecycleEntries = recycleEnabled && binnedEntries.length
          ? { ...data, recycleBin: [...data.recycleBin, ...binnedEntries] }
          : data;
        const nextData = removeVideoHistoryEntries(dataWithRecycleEntries, Array.from(historyIds));
        const nextVideos = videosRef.current.filter((video) => !wasDeleted(video));
        const nextFolders = foldersRef.current
          .map((folder) => ({ ...folder, videos: folder.videos.filter((video) => !wasDeleted(video)) }))
          .filter((folder) => folder.videos.length > 0);
        const nextGrants = grantedFoldersRef.current.map((grant) => ({
          ...grant,
          videos: grant.videos.filter((video) => !wasDeleted(video)),
          folders: grant.folders
            .map((folder) => ({ ...folder, videos: folder.videos.filter((video) => !wasDeleted(video)) }))
            .filter((folder) => folder.videos.length > 0),
        }));
        const canonicalVideos = nextVideos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined }));
        const canonicalFolders = normalizeFolders(nextFolders);
        const canonicalGrants = nextGrants.map((grant) => ({
          ...grant,
          videos: grant.videos.map((video) => ({ ...video, folderPath: video.folderPath ? canonicalFolderKey(video.folderPath) : undefined })),
          folders: normalizeFolders(grant.folders),
        }));
        const nextMetadata = { ...metadataByVideoIdRef.current };
        for (const video of removedRecords.values()) delete nextMetadata[video.id];
        await Promise.all([
          saveLocalData(nextData),
          saveCachedLibrary(canonicalVideos, canonicalFolders, canonicalGrants, allFilesDirectoryMtimes.current, cacheScanProfile.current.extensions, cacheScanProfile.current.hiddenItemsIncluded),
        ]);
        videosRef.current = canonicalVideos;
        foldersRef.current = canonicalFolders;
        grantedFoldersRef.current = canonicalGrants;
        metadataByVideoIdRef.current = nextMetadata;
        setVideos(canonicalVideos);
        setFolders(canonicalFolders);
        setGrantedFolders(canonicalGrants);
        setMetadataByVideoId(nextMetadata);
        setData(nextData);
      }

      const deletedCount = successfulTargets.length;
      setSelectedIds(failedSelectionIds);
      setDeleteTargets([]);
      if (recycleEnabled) {
        const permanentlyDeletedCount = Math.max(0, deletedCount - binnedEntries.length);
        let summary = `Moved ${binnedEntries.length} video${binnedEntries.length === 1 ? "" : "s"} to the recycle bin`;
        if (permanentlyDeletedCount) summary += `, deleted ${permanentlyDeletedCount} permanently`;
        if (failedSelectionIds.length) summary += `, ${failedSelectionIds.length} failed`;
        setNotice(summary);
      } else {
        setNotice(deletedCount === 0
          ? "Couldn't delete the selected videos"
          : `Deleted ${deletedCount} video${deletedCount === 1 ? "" : "s"}${failedSelectionIds.length ? `, ${failedSelectionIds.length} failed` : ""}`);
      }
    } catch {
      setNotice("Couldn't delete the selected videos");
    } finally {
      deleteActiveRef.current = false;
      transferActiveRef.current = false;
      setTransferProgress(null);
      setDeleteBusy(false);
    }
  };
  const openBatchRenameDialog = () => {
    const selected = selectedVideosInSelectionOrder();
    if (!selected.some(canBatchRenameVideo)) {
      setNotice("These videos can't be renamed here");
      return;
    }
    setBatchRenameVideos(selected);
    setBatchRenameName("");
    setBatchRenameExtension("");
    setBatchRenameError("");
    setBatchRenameOpen(true);
  };
  const openRenameDialog = () => {
    if (selectedIds.length >= 2) {
      openBatchRenameDialog();
      return;
    }
    const selected = selectedVideos();
    if (selected.length !== 1) return;
    const video = selected[0];
    const path = realVideoPath(video);
    if (!path || !path.startsWith("/") || !video.uri.startsWith("file://") || !video.folderPath) {
      setNotice("This video can't be renamed here");
      return;
    }
    const dot = video.filename.lastIndexOf(".");
    const extension = dot > 0 && dot < video.filename.length - 1 ? video.filename.slice(dot) : "";
    const baseName = extension ? video.filename.slice(0, dot) : video.filename;
    setRenameRequest({ sourcePath: canonicalFolderKey(path), originalName: video.filename, extension });
    setRenameValue(baseName);
    setRenameError("");
  };
  const closeRenameDialog = () => {
    if (renameBusy) return;
    setRenameRequest(null);
    setRenameValue("");
    setRenameError("");
  };
  const closeBatchRenameDialog = () => {
    if (batchRenameBusy) return;
    setBatchRenameOpen(false);
    setBatchRenameVideos([]);
    setBatchRenameName("");
    setBatchRenameExtension("");
    setBatchRenameError("");
  };
  const submitBatchRename = async () => {
    if (batchRenameBusy) return;
    const name = batchRenameName.trim();
    const extensionInput = batchRenameExtension.trim();
    const extension = extensionInput.startsWith(".") ? extensionInput.slice(1) : extensionInput;
    if (!name && !extensionInput) return;
    if (name && (name.includes("/") || (name.length > 0 && name.split("").every((character) => character === ".")))) {
      setBatchRenameError("Enter a valid name");
      return;
    }
    if (extensionInput && !/^[A-Za-z0-9]{1,10}$/.test(extension)) {
      setBatchRenameError("Enter a valid extension");
      return;
    }
    if (!name && !extension) return;
    const targets = batchRenameRows.flatMap((row) => row.canRename && row.sourcePath && row.targetPath
      ? [{ sourcePath: row.sourcePath, targetPath: row.targetPath, targetName: row.targetName }]
      : []);
    if (!targets.length) {
      setNotice("These videos can't be renamed here");
      closeBatchRenameDialog();
      return;
    }
    const targetCounts = new Map<string, number>();
    for (const target of targets) targetCounts.set(target.targetPath, (targetCounts.get(target.targetPath) ?? 0) + 1);
    if (Array.from(targetCounts.values()).some((count) => count > 1)) {
      setBatchRenameError("Nothing was renamed: names clash");
      return;
    }
    const changedTargets = targets.filter((target) => target.sourcePath !== target.targetPath);
    setBatchRenameBusy(true);
    setBatchRenameError("");
    const completed: { source: string; destination: string }[] = [];
    const rollbackBatchRenames = async (entries: { source: string; destination: string }[]) => {
      let failures = 0;
      for (const entry of [...entries].reverse()) {
        const oldName = entry.source.slice(entry.source.lastIndexOf("/") + 1);
        try {
          const rollback = await renameEntry(entry.destination, oldName);
          if (!rollback.success) failures += 1;
        } catch { failures += 1; }
      }
      return failures;
    };
    try {
      let existingTargetCount = 0;
      for (const target of changedTargets) {
        try {
          const info = await FileSystem.getInfoAsync(transferFileUri(target.targetPath));
          if (info.exists) existingTargetCount += 1;
        } catch {
          break;
        }
      }
      if (existingTargetCount > 0) {
        setBatchRenameError(`Nothing was renamed: ${existingTargetCount} name${existingTargetCount === 1 ? "" : "s"} already ${existingTargetCount === 1 ? "exists" : "exist"}`);
        return;
      }
      for (const target of changedTargets) {
        const result = await renameEntry(target.sourcePath, target.targetName);
        if (!result.success) {
          const rollbackFailures = await rollbackBatchRenames(completed);
          const reason = result.error === "exists" ? "1 name already exists" : result.error === "no_permission" ? "Permission denied" : result.error === "invalid_name" ? "Enter a valid name" : "Couldn’t rename the files";
          setBatchRenameError(rollbackFailures ? `Nothing was renamed: ${reason}; rollback failed for ${rollbackFailures} file${rollbackFailures === 1 ? "" : "s"}` : `Nothing was renamed: ${reason}`);
          return;
        }
        completed.push({ source: target.sourcePath, destination: result.newPath });
      }
      if (completed.length) await carryLibraryEntryChanges(completed, true);
      setSelectedIds([]);
      setBatchRenameOpen(false);
      setBatchRenameVideos([]);
      setBatchRenameName("");
      setBatchRenameExtension("");
      setBatchRenameError("");
      setNotice(`Renamed ${completed.length} video${completed.length === 1 ? "" : "s"}`);
    } catch (error) {
      const rollbackFailures = await rollbackBatchRenames(completed);
      const reason = error instanceof Error ? error.message : "Couldn’t rename the files";
      setBatchRenameError(rollbackFailures ? `Nothing was renamed: ${reason}; rollback failed for ${rollbackFailures} file${rollbackFailures === 1 ? "" : "s"}` : `Nothing was renamed: ${reason}`);
    } finally {
      setBatchRenameBusy(false);
    }
  };
  const submitRename = async () => {
    if (!renameRequest || renameBusy) return;
    const trimmedName = renameValue.trim();
    if (!trimmedName || trimmedName.includes("/")) {
      setRenameError("Enter a valid name");
      return;
    }
    const newName = renameRequest.extension && trimmedName.toLowerCase().endsWith(renameRequest.extension.toLowerCase())
      ? trimmedName
      : `${trimmedName}${renameRequest.extension}`;
    if (newName === renameRequest.originalName) {
      closeRenameDialog();
      return;
    }

    setRenameBusy(true);
    try {
      const result = await renameEntry(renameRequest.sourcePath, newName);
      if (!result.success) {
        setRenameError(result.error === "invalid_name" ? "Enter a valid name"
          : result.error === "exists" ? "A file with this name already exists"
            : result.error === "no_permission" ? "Permission denied"
              : "Couldn't rename");
        return;
      }
      await carryLibraryEntryChanges([{ source: renameRequest.sourcePath, destination: result.newPath }], true);
      setRenameRequest(null);
      setRenameValue("");
      setRenameError("");
      setSelectedIds([]);
      setNotice("Renamed");
    } catch {
      setRenameError("Couldn't rename");
    } finally {
      setRenameBusy(false);
    }
  };
  const openView = () => { setDraft(data.settings); setShowView(true); };
  const closeView = () => { setDraft(data.settings); setShowView(false); };
  const saveView = () => { if (draft.mode === "folders" && data.settings.mode !== "folders") { setBrowsePath(null); setAutoEnteredSingleRoot(false); setCurrentFolder(null); } saveSettings(normalizeSettings(draft)); setShowView(false); setNotice("Saved successfully"); setTimeout(() => setNotice(""), 1800); };
  const updateExtensionsImmediately = (extensions: string[]) => {
    const normalized = Array.from(new Set(extensions.map((value) => value.trim().replace(/^\./, "").toLowerCase()).filter((value) => /^[a-z0-9]{1,12}$/.test(value))));
    settingsScanSnapshot.current = { extensions: normalized, showHidden: data.settings.showHidden };
    const next = { ...data.settings, extensions: normalized };
    saveSettings(next);
    setDraft((previous) => ({ ...previous, extensions: normalized }));
  };
  const openExtensionRegistry = () => { extensionBaseRef.current = [...data.settings.extensions]; setSelectedExtensions([]); setShowExtensionRegistry(true); };
  const closeExtensionRegistry = () => {
    setShowExtensionRegistry(false);
    const changed = [...extensionBaseRef.current].sort().join("|") !== [...data.settings.extensions].sort().join("|");
    extensionBaseRef.current = [...data.settings.extensions];
    if (changed) setTimeout(() => void scan(false, "Rescanning after extension list changes."), 0);
  };
  const addRegistryExtension = () => {
    const ext = registryAddText.trim().replace(/^\./, "").toLowerCase();
    if (!/^[a-z0-9]{1,12}$/.test(ext)) { setRegistryError("Enter 1–12 letters or digits."); return; }
    if (data.settings.extensions.includes(ext)) { setRegistryError("That extension is already in the list."); return; }
    updateExtensionsImmediately([...data.settings.extensions, ext]); setRegistryAddText(""); setRegistryError(""); setShowAddExtension(false);
  };
  const removeRegistryExtensions = () => {
    updateExtensionsImmediately(data.settings.extensions.filter((ext) => !selectedExtensions.includes(ext)));
    setSelectedExtensions([]);
  };
  const restoreDefaultExtensions = () => Alert.alert("Restore default extensions?", "Your custom extension list will be replaced with the default video extensions.", [{ text: "Cancel", style: "cancel" }, { text: "Restore", onPress: () => { updateExtensionsImmediately([...STANDARD_EXTENSIONS]); setSelectedExtensions([]); } }]);
  const openRecycleBin = () => {
    closeSettingsModal();
    setRecycleBinSelectedPaths([]);
    recycleBinLongPressPathsRef.current.clear();
    setRecycleBinNotice("");
    setRecycleBinConfirm(null);
    setRecycleBinChecking(true);
    setRecycleBinNow(getRecycleBinDeletedAt());
    setShowRecycleBin(true);
  };
  const closeRecycleBin = () => {
    if (recycleBinBusy) return;
    setRecycleBinConfirm(null);
    setShowRecycleBin(false);
    setRecycleBinSelectedPaths([]);
    recycleBinLongPressPathsRef.current.clear();
  };
  const toggleRecycleBinSelection = (path: string) => setRecycleBinSelectedPaths((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path]);
  const updateRecycleBinRecords = (removedPaths: Set<string>) => {
    setData((previous) => {
      const recycleBin = previous.recycleBin.filter((entry) => !removedPaths.has(entry.binnedPath));
      if (recycleBin.length === previous.recycleBin.length) return previous;
      const next = { ...previous, recycleBin };
      void saveLocalData(next);
      return next;
    });
    setRecycleBinSelectedPaths((previous) => previous.filter((path) => !removedPaths.has(path)));
  };
  const restoreSelectedRecycleBinEntries = async () => {
    const selected = data.recycleBin.filter((entry) => recycleBinSelectedPaths.includes(entry.binnedPath));
    if (!selected.length || recycleBinBusy || recycleBinChecking || busy) return;
    setRecycleBinBusy(true);
    setRecycleBinNotice("");
    try {
      const prepared: { entry: RecycleBinEntry; folder: string }[] = [];
      for (const entry of selected) {
        const folder = await ensureRecycleRestoreFolder(entry.volumeRoot, parentDirectoryPath(entry.originalPath));
        if (folder) prepared.push({ entry, folder });
      }
      const groups = new Map<string, { entry: RecycleBinEntry; folder: string }[]>();
      for (const item of prepared) {
        const group = groups.get(item.folder) ?? [];
        group.push(item);
        groups.set(item.folder, group);
      }
      const restored: { entry: RecycleBinEntry; path: string }[] = [];
      for (const [folder, items] of groups) {
        const sourceToEntry = new Map(items.map((item) => [canonicalFolderKey(item.entry.binnedPath), item.entry]));
        const operationId = createTransferOperationId();
        try {
          const result = await transferEntries(operationId, items.map((item) => item.entry.binnedPath), folder, "move", "keepBoth");
          for (const moved of result.done) {
            const entry = sourceToEntry.get(canonicalFolderKey(moved.source));
            if (entry) restored.push({ entry, path: canonicalFolderKey(moved.destination) });
          }
        } catch { /* Any item not reported as moved remains in the bin. */ }
      }
      const restoredBinnedPaths = new Set(restored.map((item) => item.entry.binnedPath));
      const restoredIds = restored.flatMap(({ entry, path }) => [entry.id, canonicalFolderKey(entry.originalPath), canonicalFolderKey(entry.binnedPath), path]);
      if (restored.length) {
        setData((previous) => {
          const recycleBin = previous.recycleBin.filter((entry) => !restoredBinnedPaths.has(entry.binnedPath));
          const base = removeVideoHistoryEntries({ ...previous, recycleBin }, restoredIds);
          const progress = { ...base.progress };
          const playedAt = { ...base.playedAt };
          const marks = { ...base.marks };
          const autoNewIds = new Set(base.autoNewIds);
          for (const { entry, path } of restored) {
            if (entry.history.progress !== undefined) progress[path] = entry.history.progress;
            if (entry.history.playedAt !== undefined) playedAt[path] = entry.history.playedAt;
            if (entry.history.mark !== undefined) marks[path] = entry.history.mark;
            if (entry.history.automaticNew) autoNewIds.add(path);
          }
          const next = { ...base, progress, playedAt, marks, autoNewIds: Array.from(autoNewIds) };
          void saveLocalData(next);
          return next;
        });
      }
      const failedCount = selected.length - restored.length;
      setRecycleBinSelectedPaths(selected.filter((entry) => !restoredBinnedPaths.has(entry.binnedPath)).map((entry) => entry.binnedPath));
      const renamedCount = restored.filter(({ entry, path }) => path.split("/").pop() !== entry.originalName).length;
      let message = `Restored ${restored.length} ${restored.length === 1 ? "video" : "videos"}`;
      if (failedCount) message += `, ${failedCount} failed`;
      if (renamedCount) message += `, ${renamedCount} renamed`;
      message += ". Library refresh ran.";
      await scan(false, message);
      setRecycleBinNotice(message);
    } catch {
      const message = "Could not restore the selected videos.";
      setRecycleBinNotice(message);
      setNotice(message);
    } finally {
      setRecycleBinBusy(false);
    }
  };
  const deleteRecycleBinEntries = async (records: RecycleBinEntry[]) => {
    if (!records.length || recycleBinBusy || recycleBinChecking || busy) return;
    setRecycleBinBusy(true);
    setRecycleBinNotice("");
    try {
      const uniquePaths = Array.from(new Set(records.map((entry) => entry.binnedPath)));
      const result = await deleteEntries(uniquePaths);
      const deletedPaths = new Set(result.deleted.map(canonicalFolderKey));
      const removedPaths = new Set(records.filter((entry) => deletedPaths.has(canonicalFolderKey(entry.binnedPath))).map((entry) => entry.binnedPath));
      updateRecycleBinRecords(removedPaths);
      const failedCount = records.length - removedPaths.size;
      const deletedCount = removedPaths.size;
      setRecycleBinNotice(`${deletedCount} ${deletedCount === 1 ? "video" : "videos"} deleted permanently${failedCount ? `, ${failedCount} failed` : ""}.`);
    } catch {
      setRecycleBinNotice("Couldn't delete the selected files. They remain in the recycle bin.");
    } finally {
      setRecycleBinBusy(false);
      setRecycleBinConfirm(null);
    }
  };

  const exportSettings = async () => {
    try {
      const directory = FileSystem.cacheDirectory;
      if (!directory) throw new Error("Local cache is not available.");
      const uri = `${directory}my-video-player-settings.json`;
      await FileSystem.writeAsStringAsync(uri, JSON.stringify(draft, null, 2), { encoding: FileSystem.EncodingType.UTF8 });
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: "application/json", dialogTitle: "Export Azure Video Player settings" });
      else setNotice("Settings export saved to the app cache");
    } catch (error) { Alert.alert("Export failed", error instanceof Error ? error.message : "Please try again."); }
  };
  const importSettings = async () => {
    try {
      const file = await DocumentPicker.getDocumentAsync({ type: "application/json", copyToCacheDirectory: true });
      if (file.canceled || !file.assets[0]) return;
      const text = await FileSystem.readAsStringAsync(file.assets[0].uri);
      const settings = normalizeSettings(JSON.parse(text));
      saveSettings(settings); setDraft(settings); closeSettingsModal(); setNotice("Settings imported on this device");
    } catch (error) { Alert.alert("Import failed", error instanceof Error ? error.message : "Choose a valid Azure Video Player settings JSON file."); }
  };
  const showFileSortDiagnostics = !folderMode && (currentFolder !== null || !folderView);
  const sortDiagnosticDisplayText = sortDiagnostics.items.map(({ label, value }) => {
    const displayLabel = showFileSortDiagnostics ? displayName(label) : label;
    const displayValue = showFileSortDiagnostics && value === label ? displayName(value) : value;
    return `${displayLabel}: ${displayValue}`;
  }).join(" | ") || "(no items)";
  const libraryFolderPath = folderMode
    ? browsePath ?? undefined
    : data.settings.mode === "all"
      ? current?.path ?? current?.videos.find((video) => video.folderPath)?.folderPath ?? currentFolder ?? undefined
      : undefined;
  const pathBarVisible = scanned && Boolean(libraryFolderPath) && selectedIds.length === 0;
  const pathBarListPaddingBottom = 54 + 40 + safeInsets.bottom;
  const listSectionHeaderStyle = [videoListStyles.sectionHeader, lexendLoaded ? videoListStyles.regularFont : null];
  const transferPercent = transferProgress && transferProgress.bytesTotal > 0
    ? Math.max(0, Math.min(100, Math.round(transferProgress.bytesDone / transferProgress.bytesTotal * 100)))
    : 0;
  return <View style={styles.screen}>
    <SafeAreaView style={styles.screen} edges={["top", "left", "right"]}>
    <StatusBar style="light" />
    <View style={styles.header}>
      {currentFolder !== null || (folderMode && browsePath) ? <IconButton name="arrow-back" label="Back" onPress={() => { if (!goBackFolders()) setCurrentFolder(null); }} /> : null}
      <View style={styles.titleWrap}><Text style={styles.screenTitle}>{screenTitle}</Text></View>
      <IconButton name="link-outline" label="Online Library" onPress={() => setOnlineOpen(true)} /><IconButton name="options-outline" label="View options" onPress={openView} /><IconButton name="settings-outline" label="Settings" onPress={() => { setDraft(data.settings); setSettingsDiagnosticsExpanded(false); setShowSettings(true); }} />
    </View>
    {notice ? <View style={styles.notice}><Text style={styles.noticeText}>{notice}</Text><Pressable onPress={() => setNotice("")}><Ionicons name="close" size={16} color={C.secondary} /></Pressable></View> : null}
    {scanProgress ? <View style={styles.notice}><ActivityIndicator size="small" color={C.blue} /><Text numberOfLines={1} style={styles.noticeText}>Scanning {scanProgress.foldersScanned} folders · {scanProgress.currentPath}</Text></View> : null}
    {!loaded ? <View style={styles.center}><ActivityIndicator color={C.blue} /></View> : !scanned ? <View style={styles.emptyState}>
      <View style={styles.emptyGlyph}><Ionicons name="play" size={38} color={C.blue} /></View><Text style={styles.emptyTitle}>Your videos, kept local.</Text>
      <Text style={styles.emptyBody}>Scan this device to find videos already stored on it. Azure Video Player plays them directly—your media never leaves your device.</Text>
      {Platform.OS === "web" ? <Text style={styles.permissionHint}>Device scanning and playback require the Android app.</Text> : null}
      <Pressable onPress={() => void scan()} disabled={busy || Platform.OS === "web"} style={[styles.primaryButton, (busy || Platform.OS === "web") && styles.disabledButton]}>{busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="scan-outline" size={19} color="#fff" />}<Text style={styles.primaryButtonText}>{busy ? "Scanning…" : "Scan this device"}</Text></Pressable>
      {Platform.OS === "android" ? <Pressable onPress={() => void scanFolder()} disabled={busy} style={styles.secondaryScanButton}><Ionicons name="folder-open-outline" size={17} color={C.blue} /><Text style={styles.secondaryScanText}>Choose a storage folder</Text></Pressable> : null}
      <Text style={styles.supportCaption}>Android may block broad drive roots, Downloads and protected Android folders. Folders mode lists roots only when Android exposes their file paths.</Text>
    </View> : folderView ? <FlatList
      key={`folders-${data.settings.layout}`} data={folderMode && !browsePath ? sortFolderRows(storageRoots) : sortFolderRows(visibleFolders)} keyExtractor={(item) => item.id} numColumns={data.settings.layout === "grid" ? 2 : 1}
      contentContainerStyle={[styles.listContent, pathBarVisible ? { paddingBottom: pathBarListPaddingBottom } : null, styles.listFill, !visibleFolders.length && styles.emptyList]} columnWrapperStyle={data.settings.layout === "grid" ? styles.gridRow : undefined}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void scan(false)} tintColor={C.blue} progressBackgroundColor={C.surface} />}
      renderItem={({ item }) => <FolderCard folder={item} layout={data.settings.layout} lexendLoaded={lexendLoaded} lastPlayed={item.videos.some((video) => data.lastPlayedByFolder[video.albumId ?? "device"] === video.id)} titleColor={folderMode ? item.videos.some((video) => video.id === lastPlayedUnfinishedVideoId) ? C.blue : C.text : data.settings.mode === "all" ? item.videos.some((video) => video.id === lastPlayedUnfinishedVideoId) ? C.blue : C.text : undefined} listTitleColor={folderListTitleColor(item, folderFinishCounts, folderMode, folderMode ? item.videos.some((video) => video.id === lastPlayedUnfinishedVideoId) : data.settings.mode === "all" && item.videos.some((video) => video.id === lastPlayedUnfinishedVideoId))} unplayed={item.videos.filter((video) => isNewVideo(video, data)).length} onPress={() => folderMode ? setBrowsePath(item.path ?? null) : openFolder(item)} />}
      ListEmptyComponent={<EmptyResults title="No video folders" detail="Folders appear when Android's media library contains videos." />}
    /> : <FlatList
      key={`videos-${data.settings.layout}`} data={folderMode && browsePath ? directBrowseVideos : folderVideos} keyExtractor={(item) => item.id} numColumns={data.settings.layout === "grid" ? 2 : 1}
      contentContainerStyle={[styles.listContent, pathBarVisible ? { paddingBottom: pathBarListPaddingBottom } : null, styles.listFill, !(folderMode && browsePath ? directBrowseVideos.length || browseChildren.length : folderVideos.length) && styles.emptyList]} columnWrapperStyle={data.settings.layout === "grid" ? styles.gridRow : undefined}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void scan(false)} tintColor={C.blue} progressBackgroundColor={C.surface} />}
      ListHeaderComponent={folderMode && browsePath && (browseChildren.length > 0 || directBrowseVideos.length > 0) ? <View>{browseChildren.length ? <><Text style={data.settings.layout === "list" ? listSectionHeaderStyle : [styles.folderVideosLabel, { marginTop: 0 }]}>Folders</Text>{sortFolderRows(browseChildren).map((folder) => <FolderCard key={folder.id} folder={folder} layout={data.settings.layout} lexendLoaded={lexendLoaded} lastPlayed={folder.videos.some((video) => data.lastPlayedByFolder[video.albumId ?? "device"] === video.id)} titleColor={folder.videos.some((video) => video.id === lastPlayedUnfinishedInBrowse) ? C.blue : C.text} listTitleColor={folderListTitleColor(folder, folderFinishCounts, true, folder.videos.some((video) => video.id === lastPlayedUnfinishedInBrowse))} unplayed={folder.videos.filter((video) => isNewVideo(video, data)).length} onPress={() => setBrowsePath(folder.path ?? null)} />)}</> : null}{directBrowseVideos.length ? <Text style={data.settings.layout === "list" ? listSectionHeaderStyle : [styles.folderVideosLabel, !browseChildren.length && { marginTop: 0 }]}>Videos</Text> : null}</View> : currentFolder !== null ? <View>{data.settings.mode === "folders" && openedChildFolders.length ? <><Text style={data.settings.layout === "list" ? listSectionHeaderStyle : styles.folderVideosLabel}>Folders</Text>{openedChildFolders.map((folder) => <FolderCard key={folder.id} folder={folder} layout={data.settings.layout} lexendLoaded={lexendLoaded} lastPlayed={folder.videos.some((video) => data.lastPlayedByFolder[video.albumId ?? "device"] === video.id)} listTitleColor={folderListTitleColor(folder, folderFinishCounts, true, folder.videos.some((video) => data.lastPlayedByFolder[video.albumId ?? "device"] === video.id))} unplayed={folder.videos.filter((video) => isNewVideo(video, data)).length} onPress={() => openFolder(folder)} />)}</> : null}<Text style={data.settings.layout === "list" ? listSectionHeaderStyle : styles.folderVideosLabel}>Videos</Text></View> : undefined}
      renderItem={({ item }) => <VideoCard video={item} layout={data.settings.layout} settings={data.settings} lexendLoaded={lexendLoaded} isNew={isNewVideo(item, data)} playedAt={data.playedAt[item.id]} progress={data.progress[item.id]} mark={data.marks[item.id]} selected={selectedIds.includes(item.id)} lastPlayed={data.lastPlayedByFolder[item.albumId ?? "device"] === item.id} titleColor={data.settings.mode === "files" && currentFolder === null ? isPlayHistoryVideoFinished(item, data) ? C.secondary : lastPlayedUnfinishedVideoId === item.id ? C.blue : C.text : data.settings.mode === "all" && currentFolder !== null ? isPlayHistoryVideoFinished(item, data) ? C.secondary : lastPlayedUnfinishedInCurrentFolder === item.id ? C.blue : C.text : folderMode && browsePath ? isPlayHistoryVideoFinished(item, data) ? C.secondary : lastPlayedUnfinishedInBrowse === item.id ? C.blue : C.text : undefined} onLongPress={() => toggleSelection(item)} onMetadata={receiveVideoMetadata} onPress={() => { if (selectedIds.length) { toggleSelection(item); return; } setPlayerPlaylist([...visiblePlaybackVideos]); setPlayerComponentKey(item.id); resetPlayerPipSignals(); setSelectedVideo(item); }} /> }
      ListEmptyComponent={folderMode && browsePath && browseChildren.length ? undefined : currentFolder !== null ? <EmptyResults title="No videos found in this folder" detail={`Looked for folder key: ${currentFolder}. ${folderEmptyReason}`} /> : folderMode && browsePath ? undefined : <EmptyResults title="No videos here" detail="Try another folder or scan the device again." action="Scan again" onAction={() => void scan()} />}
    />}
    {pathBarVisible ? <View pointerEvents="none" style={[styles.pathBar, { bottom: 0, height: 40 + safeInsets.bottom, paddingBottom: safeInsets.bottom }]}><MCI name="folder" size={24} color="#B8B8BD" /><Text numberOfLines={1} ellipsizeMode="head" style={[styles.pathText, lexendLoaded ? videoListStyles.regularFont : null]}>{libraryFolderPath}</Text></View> : null}
    {scanned && selectedIds.length ? <View style={styles.bottomBar}><View style={{ flexDirection: "row", gap: 9 }}>
      <IconButton name="checkbox-outline" label="Select all" onPress={() => setSelectedIds((folderMode ? directBrowseVideos : folderVideos).map((video) => video.id))} />
      <IconButton name="move-outline" label="Move" onPress={() => { if (!transferActiveRef.current) openDestinationBrowser("move"); }} />
      <IconButton name="copy-outline" label="Copy" onPress={() => { if (!transferActiveRef.current) openDestinationBrowser("copy"); }} />
      <IconButton name="flag-outline" label="Mark as" onPress={() => Alert.alert("Mark as", "Choose a state for the selected videos.", [{ text: "Last played", onPress: () => markSelected("lastPlayed") }, { text: "Finished", onPress: () => markSelected("finished") }, { text: "New", onPress: () => markSelected("new") }, { text: "None", onPress: () => markSelected(null) }, { text: "Cancel", style: "cancel" }])} />
      <IconButton name="pencil-outline" label="Rename" onPress={openRenameDialog} />
      <IconButton name="trash-outline" label="Delete" onPress={openDeleteConfirmation} />
      <IconButton name="close" label="Clear selection" onPress={() => setSelectedIds([])} />
    </View><Text style={styles.bottomCount}>{selectedIds.length} selected</Text><View style={{ flexDirection: "row", gap: 7 }}></View></View> : null}

    {destinationRequest ? <DestinationBrowser
      mode={destinationRequest.mode}
      selectedCount={destinationRequest.selectedCount}
      selectedParentDirs={destinationRequest.selectedParentDirs}
      onConfirm={(path) => { const request = destinationRequest; setDestinationRequest(null); if (request) setTimeout(() => { void beginDestinationTransfer(request.mode, path); }, 0); }}
      onClose={() => setDestinationRequest(null)}
    /> : null}

    <Modal visible={deleteTargets.length > 0} transparent animationType="fade" onRequestClose={closeDeleteConfirmation} statusBarTranslucent>
      <View style={styles.transferModalBackdrop}><View style={styles.transferDialog}>
        <Text style={styles.transferDialogTitle}>{data.settings.recycleBin ? "Move to recycle bin?" : deleteTargets.length === 1 ? `Delete "${fileNameWithoutFinalExtension(deleteTargets[0].filename)}"?` : `Delete ${deleteTargets.length} videos?`}</Text>
        <Text style={styles.transferDialogCopy}>{data.settings.recycleBin
          ? `${deleteTargets.length === 1 ? `"${fileNameWithoutFinalExtension(deleteTargets[0].filename)}" will be moved to the recycle bin.` : "The videos will be moved to the recycle bin."}${deleteTargets.filter((video) => nativePathForVideo(video) === undefined).length ? ` ${deleteTargets.filter((video) => nativePathForVideo(video) === undefined).length} of them can't be moved to the recycle bin and will be deleted permanently.` : ""}`
          : "The files will be permanently deleted from this device. This can't be undone."}</Text>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 24, marginTop: 20 }}>
          <Pressable disabled={deleteBusy} onPress={closeDeleteConfirmation}><Text style={{ color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4, opacity: deleteBusy ? 0.55 : 1 }}>CANCEL</Text></Pressable>
          <Pressable disabled={deleteBusy} onPress={() => { void performDelete(); }}><Text style={{ color: data.settings.recycleBin ? C.blue : C.red, fontSize: 13, fontWeight: "700", letterSpacing: 0.4, opacity: deleteBusy ? 0.55 : 1 }}>{deleteBusy ? data.settings.recycleBin ? "MOVING…" : "DELETING…" : data.settings.recycleBin ? "MOVE TO BIN" : "DELETE"}</Text></Pressable>
        </View>
      </View></View>
    </Modal>

    <Modal visible={renameRequest !== null} transparent animationType="fade" onRequestClose={closeRenameDialog} statusBarTranslucent>
      <View style={styles.transferModalBackdrop}><View style={styles.transferDialog}>
        <Text style={styles.transferDialogTitle}>Rename</Text>
        <TextInput
          value={renameValue}
          onChangeText={(value) => { setRenameValue(value); setRenameError(""); }}
          placeholder="File name"
          placeholderTextColor={C.tertiary}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          selectTextOnFocus
          returnKeyType="done"
          onSubmitEditing={() => { void submitRename(); }}
          style={styles.registryInput}
        />
        {renameError ? <Text style={{ color: C.red, fontSize: 13, marginTop: 8 }}>{renameError}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 24, marginTop: 22 }}>
          <Pressable disabled={renameBusy} onPress={closeRenameDialog}><Text style={{ color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4 }}>CANCEL</Text></Pressable>
          <Pressable disabled={renameBusy} onPress={() => { void submitRename(); }}><Text style={{ color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4, opacity: renameBusy ? 0.55 : 1 }}>RENAME</Text></Pressable>
        </View>
      </View></View>
    </Modal>

    <Modal visible={streamOpen} transparent animationType="fade" onRequestClose={cancelStream} statusBarTranslucent>
      <View style={styles.transferModalBackdrop}><View style={styles.transferDialog}>
        <Text style={styles.transferDialogTitle}>Stream online video</Text>
        <TextInput
          value={streamUrl}
          onChangeText={(value) => { setStreamUrl(value); setStreamError(""); }}
          placeholder="Paste a video or web page link"
          placeholderTextColor={C.tertiary}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          keyboardType="url"
          returnKeyType="go"
          onSubmitEditing={() => { if (!streamChecking) void startStream(); }}
          style={styles.registryInput}
        />
        {streamChecking ? <Text style={{ color: C.secondary, fontSize: 13, marginTop: 8 }}>Checking link…</Text> : null}
        {streamError ? <Text style={{ color: C.red, fontSize: 13, marginTop: 8 }}>{streamError}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 24, marginTop: 22 }}>
          <Pressable onPress={cancelStream}><Text style={{ color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4 }}>CANCEL</Text></Pressable>
          <Pressable disabled={streamChecking} onPress={() => void startStream()}><Text style={{ color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4 }}>OK</Text></Pressable>
        </View>
      </View></View>
    </Modal>
    <Modal visible={batchRenameOpen} transparent animationType="fade" onRequestClose={closeBatchRenameDialog} statusBarTranslucent>
      <View style={styles.transferModalBackdrop}><View style={styles.transferDialog}>
        <Text style={styles.transferDialogTitle}>Batch Rename</Text>
        <ScrollView style={{ maxHeight: 76, marginTop: 12 }} contentContainerStyle={{ gap: 4 }}>
          {batchRenameRows.map((row) => <Text key={row.video.id} style={{ color: row.canRename ? "#fff" : C.tertiary, fontSize: 12, lineHeight: 18 }}>{row.previewName}</Text>)}
        </ScrollView>
        {batchRenameSkippedCount ? <Text style={{ color: C.tertiary, fontSize: 11, marginTop: 7 }}>{batchRenameSkippedCount} video{batchRenameSkippedCount === 1 ? "" : "s"} can&apos;t be renamed here and will be skipped</Text> : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14 }}>
          <TextInput value={batchRenameName} onChangeText={(value) => { setBatchRenameName(value); setBatchRenameError(""); }} placeholder="Name" placeholderTextColor={C.tertiary} autoCapitalize="none" autoCorrect={false} style={[styles.registryInput, { flex: 1, minWidth: 0 }]} />
          <Text style={{ color: C.secondary, fontSize: 16 }}>.</Text>
          <TextInput value={batchRenameExtension} onChangeText={(value) => { setBatchRenameExtension(value); setBatchRenameError(""); }} placeholder="ext" placeholderTextColor={C.tertiary} autoCapitalize="none" autoCorrect={false} style={[styles.registryInput, { width: 76, paddingHorizontal: 8 }]} onSubmitEditing={() => { void submitBatchRename(); }} returnKeyType="done" />
        </View>
        {batchRenameShowExtensionHint ? <Text style={{ color: C.tertiary, fontSize: 11, marginTop: 8 }}>This extension isn&apos;t in your video extensions, so the files may disappear from the library.</Text> : null}
        {batchRenameError ? <Text style={{ color: C.red, fontSize: 13, marginTop: 8 }}>{batchRenameError}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 24, marginTop: 22 }}>
          <Pressable disabled={batchRenameBusy} onPress={closeBatchRenameDialog}><Text style={{ color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4, opacity: batchRenameBusy ? 0.45 : 1 }}>CANCEL</Text></Pressable>
          <Pressable disabled={batchRenameBusy || (!batchRenameNameValue && !batchRenameExtensionInputValue)} onPress={() => { void submitBatchRename(); }}><Text style={{ color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4, opacity: batchRenameBusy || (!batchRenameNameValue && !batchRenameExtensionInputValue) ? 0.45 : 1 }}>RENAME</Text></Pressable>
        </View>
      </View></View>
    </Modal>

    <Modal visible={!!transferConflict} transparent animationType="fade" onRequestClose={cancelTransferConflict} statusBarTranslucent>
      <View style={styles.transferModalBackdrop}><View style={styles.transferDialog}>
        <Text style={styles.transferDialogTitle}>Name conflict</Text>
        <Text style={styles.transferDialogCopy}>{transferConflict?.conflictCount ?? 0} selected videos already exist in this folder.</Text>
        <View style={styles.transferConflictActions}>
          <Pressable style={styles.transferDialogButton} onPress={() => resolveTransferConflict("replace")}><Text style={styles.transferDialogButtonText}>Replace</Text></Pressable>
          <Pressable style={styles.transferDialogButton} onPress={() => resolveTransferConflict("keepBoth")}><Text style={styles.transferDialogButtonText}>Keep both</Text></Pressable>
          <Pressable style={styles.transferDialogButton} onPress={() => resolveTransferConflict("skip")}><Text style={styles.transferDialogButtonText}>Skip</Text></Pressable>
          <Pressable style={styles.transferDialogButton} onPress={cancelTransferConflict}><Text style={styles.transferDialogButtonText}>Cancel</Text></Pressable>
        </View>
      </View></View>
    </Modal>

    <Modal visible={!!transferProgress} transparent animationType="fade" onRequestClose={() => {}} statusBarTranslucent>
      <View style={styles.transferModalBackdrop}><View style={styles.transferProgressDialog}>
        <Text style={styles.transferProgressTitle}>{transferProgress?.mode === "move" ? "Moving…" : "Copying…"}</Text>
        {transferProgress?.currentName ? <Text numberOfLines={1} ellipsizeMode="tail" style={styles.transferProgressName}>{displayName(transferProgress.currentName)}</Text> : null}
        <Text style={styles.transferProgressMeta}>File {transferProgress ? Math.min(transferProgress.fileIndex || 1, transferProgress.fileCount) : 0} of {transferProgress?.fileCount ?? 0}</Text>
        <View style={styles.transferProgressTrack}><View style={[styles.transferProgressValue, { width: `${transferPercent}%` }]} /></View>
        <Text style={styles.transferProgressMeta}>{transferPercent}%  •  {formatTransferSize(transferProgress?.bytesDone ?? 0)} of {formatTransferSize(transferProgress?.bytesTotal ?? 0)}</Text>
        <Pressable disabled={transferCancelPending} style={styles.transferCancelButton} onPress={() => {
          if (!transferProgress || transferCancelPending) return;
          if (cancelTransfer(transferProgress.operationId)) setTransferCancelPending(true);
        }}><Text style={styles.transferCancelText}>CANCEL</Text></Pressable>
      </View></View>
    </Modal>

    <Modal visible={showView} transparent animationType="fade" onRequestClose={closeView} statusBarTranslucent>
      <View style={styles.viewBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={closeView} /><View style={styles.viewCard}>
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.viewContent}>
          <View style={styles.viewModeLayout}>
            <View style={styles.modeGroup}><Text style={styles.viewHeading}>View Mode</Text><View style={styles.iconOptions}>{MODE_OPTIONS.map((item) => { const color = draft.mode === item.key ? C.blue : C.secondary; return <Pressable key={item.key} onPress={() => setDraft((value) => ({ ...value, mode: item.key }))} style={styles.iconOption}>{item.key === "all" ? <View style={styles.allFoldersGlyph}><MCI name="folder-outline" size={23} color={color} /><Text style={[styles.allFoldersGlyphText, { color }]}>ALL</Text></View> : <MCI name={item.key === "files" ? "file-document-outline" : "folder-open-outline"} size={23} color={color} />}<Text numberOfLines={1} adjustsFontSizeToFit style={[styles.iconOptionText, draft.mode === item.key && styles.optionSelected]}>{item.label}</Text></Pressable>; })}</View></View>
            <View style={styles.verticalDivider} />
            <View style={styles.layoutGroup}><Text style={styles.viewHeading}>Layout</Text><View style={styles.iconOptions}>{LAYOUT_OPTIONS.map((item) => <Pressable key={item.key} onPress={() => setDraft((value) => ({ ...value, layout: item.key }))} style={styles.iconOption}><MCI name={item.key === "list" ? "view-headline" : "view-grid-outline"} size={23} color={draft.layout === item.key ? C.blue : C.secondary} /><Text numberOfLines={1} style={[styles.iconOptionText, draft.layout === item.key && styles.optionSelected]}>{item.label}</Text></Pressable>)}</View></View>
          </View>
          <View style={styles.viewSection}><Text style={styles.viewHeading}>Sort</Text><View style={styles.sortIconGrid} onLayout={(event) => { const width = event.nativeEvent.layout.width; setSortGridWidth((current) => current === width ? current : width); }}>{SORT_OPTIONS.map((option) => <Pressable key={option.key} onPress={() => setDraft((value) => ({ ...value, sort: option.key }))} style={[styles.sortIconOption, sortGridWidth > 0 ? { width: Math.floor(sortGridWidth / SORT_GRID_COLUMNS) } : null]}><SortGlyph sort={option.key} color={draft.sort === option.key ? C.blue : C.secondary} /><Text style={[styles.sortIconLabel, { maxWidth: "100%", flexShrink: 1 }, draft.sort === option.key && styles.optionSelected]}>{option.label}</Text></Pressable>)}</View>
            <View style={styles.directionControl}><Text style={styles.directionCaption}>Direction</Text><View style={styles.segmented}>{(SORT_OPTIONS.find((option) => option.key === draft.sort) ?? SORT_OPTIONS[0]).directions.map((direction, index) => <Pressable key={direction} onPress={() => setDraft((value) => ({ ...value, ascending: index === 0 }))} style={[styles.segment, draft.ascending === (index === 0) && styles.segmentOn]}><Ionicons name={index === 0 ? "arrow-up" : "arrow-down"} size={14} color={draft.ascending === (index === 0) ? C.blue : C.secondary} /><Text style={[styles.segmentText, draft.ascending === (index === 0) && styles.optionSelected]}>{draft.sort === "status" ? (index === 0 ? "Last played first" : "New first") : direction}</Text></Pressable>)}</View></View>
          </View>
          <Pressable style={styles.disclosure} onPress={() => setFieldsOpen((value) => !value)}><Text style={styles.viewHeading}>Fields</Text><Ionicons name={fieldsOpen ? "chevron-up" : "chevron-down"} size={18} color={C.text} /></Pressable>
          {fieldsOpen ? <View style={styles.checkGrid}>{FIELDS.map((field) => <Pressable key={field.key} style={styles.checkItem} onPress={() => setDraft((value) => ({ ...value, fields: { ...value.fields, [field.key]: !value.fields[field.key] } }))}><View style={[styles.checkbox, draft.fields[field.key] && styles.checkboxOn]}>{draft.fields[field.key] ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}</View><Text style={styles.checkText}>{field.key === "playTime" ? "Played time" : field.label}</Text></Pressable>)}</View> : null}
          <Pressable style={[styles.disclosure, styles.advancedDisclosure]} onPress={() => setAdvancedOpen((value) => !value)}><Text style={styles.viewHeading}>Advanced</Text><Ionicons name={advancedOpen ? "chevron-up" : "chevron-down"} size={18} color={C.text} /></Pressable>
          {advancedOpen ? <View style={styles.advancedRows}><ToggleRow label="Display length over thumbnail" value={draft.displayLengthOnThumbnail} onPress={() => setDraft((value) => ({ ...value, displayLengthOnThumbnail: !value.displayLengthOnThumbnail }))} /><ToggleRow label="Show hidden files and folders" value={draft.showHidden} onPress={() => setDraft((value) => ({ ...value, showHidden: !value.showHidden }))} /><ToggleRow label="Recognise .nomedia" value={draft.recognizeNomedia} onPress={() => setDraft((value) => ({ ...value, recognizeNomedia: !value.recognizeNomedia }))} /></View> : null}
        </ScrollView><View style={styles.viewFooter}><Pressable onPress={closeView}><Text style={styles.viewCancel}>Cancel</Text></Pressable><Pressable onPress={saveView}><Text style={styles.viewDone}>Done</Text></Pressable></View>
      </View></View>
    </Modal>

    <Modal visible={showSettings} animationType="slide" onRequestClose={() => { if (filenSignInPageOpen) { closeFilenSignInPage(); return; } closeSettingsModal(); }} statusBarTranslucent><SafeAreaView style={[styles.modalScreen, filenSignInPageOpen && filenAccountStyles.signInModalScreen]} edges={["top", "bottom"]}>
      <View style={styles.modalHeader}><Text style={styles.modalTitle}>Settings</Text><Pressable onPress={closeSettingsModal}><Ionicons name="close" size={22} color={C.secondary} /></Pressable></View>
      <ScrollView contentContainerStyle={styles.settingsContent}>
        <Pressable accessibilityRole="button" accessibilityLabel={filenAccountEmail ? `Filen account, signed in as ${filenAccountEmail}` : "Sign in to Filen"} style={filenAccountStyles.card} disabled={!filenAccountEmailLoaded || filenAccountBusy} onPress={() => {
          if (filenAccountEmail) {
            if (filenAccountPanelOpen) closeFilenAccountPanel();
            else { setFilenAccountError(""); setFilenAccountPanelOpen(true); }
            return;
          }
          setFilenAccountEmailInput("");
          setFilenAccountPasswordInput("");
          setFilenAccountTwoFactorInput("");
          setFilenAccountError("");
          setFilenAccountPasswordVisible(false);
          setFilenSignInPageOpen(true);
        }}>
          <View style={filenAccountStyles.avatar}>{FILEN_ACCOUNT_AVATAR_STOPS.map((color, index) => <View key={color} style={[filenAccountStyles.avatarBand, { left: index * 3, backgroundColor: color }]} />)}<Ionicons name="person" size={20} color="#F4FBFD" /></View>
          {filenAccountEmail ? <View style={filenAccountStyles.cardText}>
            <Text numberOfLines={1} ellipsizeMode="tail" style={filenAccountStyles.cardTitle}>{filenAccountEmail}</Text>
            {filenRestorePhase ? <View style={filenAccountStyles.restoreStatus}><ActivityIndicator size="small" color={C.blue} /><Text style={filenAccountStyles.cardSubtitle}>{filenRestorePhase === "looking" ? "Looking for backup…" : "Restoring backup…"}</Text></View> : <Text style={filenAccountStyles.cardSubtitle}>{filenBackupRunning ? "Backing up…" : filenBackupStatus.lastResult === "auth-failed" ? "Backup failed, sign in again" : filenBackupStatus.lastResult === "failed" ? "Backup failed, will retry" : filenBackupStatus.lastSuccessAt ? <>Last backup: <RelativeTimeText timestamp={Date.parse(filenBackupStatus.lastSuccessAt)} /></> : "Signed in"}</Text>}
          </View> : <Text style={filenAccountStyles.cardTitle}>{filenAccountEmailLoaded ? "Login" : "Checking account…"}</Text>}
        </Pressable>
        {filenAccountPanelOpen && filenAccountEmail ? <View style={filenAccountStyles.panel}>
          {filenAccountEmail ? <>
            {filenAccountError ? <Text style={filenAccountStyles.error}>{filenAccountError}</Text> : null}
            <View style={filenAccountStyles.actions}>
              <Pressable accessibilityRole="button" onPress={closeFilenAccountPanel} disabled={filenAccountBusy}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <View style={filenAccountStyles.signedInActionGroup}>
                <Pressable accessibilityRole="button" style={filenAccountStyles.restoreButton} onPress={() => { void findAndPromptFilenRestore(false); }} disabled={filenAccountBusy || filenRestorePhase !== null || filenBackupRunning || filenRestorePromptOpen}>{filenRestorePhase ? <ActivityIndicator size="small" color={C.blue} /> : null}<Text style={[styles.settingsActionText, filenAccountStyles.restoreButtonText]}>{filenRestorePhase === "looking" ? "Looking…" : filenRestorePhase === "restoring" ? "Restoring…" : "Restore from backup"}</Text></Pressable>
                <Pressable accessibilityRole="button" style={filenAccountStyles.signOutButton} onPress={() => { void runFilenAccountSignOut(); }} disabled={filenAccountBusy || filenRestorePhase !== null || filenRestorePromptOpen}>{filenAccountBusy ? <ActivityIndicator size="small" color={C.blue} /> : null}<Text style={styles.settingsActionText}>{filenAccountBusy ? "Signing out…" : "Sign out"}</Text></Pressable>
              </View>
            </View>
          </> : <>
            <TextInput accessibilityLabel="Filen account email" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" editable={!filenAccountBusy} placeholder="Email" placeholderTextColor={C.secondary} value={filenAccountEmailInput} onChangeText={setFilenAccountEmailInput} style={filenAccountStyles.input} />
            <TextInput accessibilityLabel="Filen account password" secureTextEntry editable={!filenAccountBusy} placeholder="Password" placeholderTextColor={C.secondary} value={filenAccountPasswordInput} onChangeText={setFilenAccountPasswordInput} style={filenAccountStyles.input} />
            <TextInput accessibilityLabel="Optional Filen two-factor code" autoCapitalize="none" autoCorrect={false} keyboardType="number-pad" maxLength={12} editable={!filenAccountBusy} placeholder="2FA code (optional)" placeholderTextColor={C.secondary} value={filenAccountTwoFactorInput} onChangeText={(value) => setFilenAccountTwoFactorInput(value.replace(/\D/g, ""))} style={filenAccountStyles.input} />
            {filenAccountError ? <Text style={filenAccountStyles.error}>{filenAccountError}</Text> : null}
            <View style={filenAccountStyles.actions}>
              <Pressable accessibilityRole="button" onPress={closeFilenAccountPanel} disabled={filenAccountBusy}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <Pressable accessibilityRole="button" style={[filenAccountStyles.signInButton, filenAccountBusy && styles.disabledButton]} onPress={() => { void runFilenAccountSignIn(); }} disabled={filenAccountBusy}>{filenAccountBusy ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}<Text style={filenAccountStyles.signInText}>{filenAccountBusy ? "Signing in…" : "Sign in"}</Text></Pressable>
            </View>
          </>}
        </View> : null}
        <Text style={[styles.settingsSectionTitle, filenAccountStyles.firstSectionTitle]}>STORAGE</Text>
        <Text style={styles.settingsInfoRow}>{allFilesGranted ? "All files access is granted. The direct scan can search exposed internal, SD-card and USB storage paths." : "All files access is not granted. Device scanning will use Android’s media index and saved folder grants."}</Text>
        {Platform.OS === "android" && Number(Platform.Version) >= 30 ? <Pressable accessibilityRole="button" style={styles.settingsRow} onPress={() => { void openAllFilesAccessSettings(); }}><View style={{ flex: 1 }}><Text style={styles.settingsRowTitle}>{allFilesGranted ? "Review All files access" : "Allow All files access"}</Text><Text style={styles.settingsRowDetail}>Opens Android Settings. Return here to refresh the permission status.</Text></View><Ionicons name="chevron-forward" size={18} color={C.blue} /></Pressable> : Platform.OS === "android" ? <Text style={styles.settingsInfoRow}>Direct All files access requires Android 11 or later.</Text> : null}
        <Pressable accessibilityRole="button" style={styles.settingsRow} onPress={openExtensionRegistry}><View style={{ flex: 1 }}><Text style={styles.settingsRowTitle}>File extensions</Text><Text style={styles.settingsRowDetail}>Select file extensions for folder scanning.</Text></View><Ionicons name="chevron-forward" size={18} color={C.blue} /></Pressable>

        {DYNAMIC_COLOUR_SUPPORTED ? <>
          <Text style={styles.settingsSectionTitle}>APPEARANCE</Text>
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: dynamicColour }} style={styles.settingsToggleRow} onPress={toggleDynamicColour}><View style={{ flex: 1, paddingRight: 12 }}><Text style={styles.settingsRowTitle}>Dynamic colour</Text><Text style={styles.settingsRowDetail}>Use your device’s theme colour as the accent colour.</Text></View><View style={[styles.switch, dynamicColour && styles.switchOn]}><View style={[styles.knob, dynamicColour && styles.knobOn]} /></View></Pressable>
        </> : null}

        <Text style={styles.settingsSectionTitle}>RECYCLE BIN</Text>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: draft.recycleBin }} style={styles.settingsToggleRow} onPress={() => setDraft((value) => ({ ...value, recycleBin: !value.recycleBin }))}><View style={{ flex: 1, paddingRight: 12 }}><Text style={styles.settingsRowTitle}>Recycle bin</Text><Text style={styles.settingsRowDetail}>Deleted videos are moved to the recycle bin instead of being deleted permanently.</Text></View><View style={[styles.switch, draft.recycleBin && styles.switchOn]}><View style={[styles.knob, draft.recycleBin && styles.knobOn]} /></View></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Open Recycle bin" style={styles.settingsRow} onPress={openRecycleBin}><Text style={styles.settingsSummaryText}>{data.recycleBin.length ? `${data.recycleBin.length} ${data.recycleBin.length === 1 ? "video" : "videos"} · ${formatRecycleBinSize(data.recycleBin.reduce((total, entry) => total + Math.max(0, entry.size), 0))}` : "Empty"}</Text><Ionicons name="chevron-forward" size={18} color={C.blue} /></Pressable>

        <Text style={styles.settingsSectionTitle}>DATA</Text>
        <View style={styles.settingsRow}><View style={{ flex: 1 }}><Text style={styles.settingsRowTitle}>Import settings</Text><Text style={styles.settingsRowDetail}>Restore preferences from an Azure Video Player JSON file</Text></View><Pressable accessibilityRole="button" style={styles.settingsTextActionHitArea} onPress={() => void importSettings()}><Text style={styles.settingsActionText}>Import</Text></Pressable></View>
        <View style={styles.settingsRow}><View style={{ flex: 1 }}><Text style={styles.settingsRowTitle}>Export settings</Text><Text style={styles.settingsRowDetail}>Share a backup of these preferences</Text></View><Pressable accessibilityRole="button" style={styles.settingsTextActionHitArea} onPress={() => void exportSettings()}><Text style={styles.settingsActionText}>Export</Text></Pressable></View>
        <Text style={styles.settingsFooterNote}>Preferences and playback history stay on this device.</Text>
      </ScrollView><View style={styles.modalActions}><Pressable style={[styles.cancelButton, filenRestorePhase === "restoring" && styles.disabledButton]} disabled={filenRestorePhase === "restoring"} onPress={() => { setDraft(data.settings); closeSettingsModal(); }}><Text style={styles.cancelText}>Cancel</Text></Pressable><Pressable style={[styles.primaryButton, filenRestorePhase === "restoring" && styles.disabledButton]} disabled={filenRestorePhase === "restoring"} onPress={() => { const settings = normalizeSettings(draft); saveSettings(settings); closeSettingsModal(); setNotice("Saved successfully"); setTimeout(() => setNotice(""), 1800); if (filenAccountEmail) { setFilenBackupRunning(true); filenBackupRunningRef.current = true; queueFilenSettingsBackup(settings, Constants.expoConfig?.version ?? "", (running, status) => { setFilenBackupRunning(running); filenBackupRunningRef.current = running; if (status) setFilenBackupStatus(status); }); } }}><Text style={styles.primaryButtonText}>Done</Text></Pressable></View>
      {filenSignInPageOpen ? <View style={[filenAccountStyles.signInPage, { paddingTop: safeInsets.top }]}>
        <KeyboardAvoidingView style={filenAccountStyles.signInKeyboard} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <View style={filenAccountStyles.signInHeader}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={closeFilenSignInPage} disabled={filenAccountBusy} style={filenAccountStyles.signInBackButton}>
              <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
            </Pressable>
            <Text style={filenAccountStyles.signInHeaderTitle}>Sign in</Text>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={[filenAccountStyles.signInContent, { paddingBottom: safeInsets.bottom + 16 }]}>
            <View style={filenAccountStyles.signInFieldCard}>
              <View style={filenAccountStyles.signInFieldContent}>
                <Text style={filenAccountStyles.signInFieldLabel}>Email</Text>
                <TextInput accessibilityLabel="Filen account email" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" keyboardAppearance="dark" textContentType="emailAddress" returnKeyType="next" editable={!filenAccountBusy} value={filenAccountEmailInput} onChangeText={setFilenAccountEmailInput} style={filenAccountStyles.signInFieldInput} />
              </View>
            </View>
            <View style={filenAccountStyles.signInFieldCard}>
              <View style={filenAccountStyles.signInFieldContent}>
                <Text style={filenAccountStyles.signInFieldLabel}>Password</Text>
                <TextInput accessibilityLabel="Filen account password" autoCapitalize="none" autoCorrect={false} secureTextEntry={!filenAccountPasswordVisible} keyboardAppearance="dark" textContentType="password" returnKeyType="done" editable={!filenAccountBusy} value={filenAccountPasswordInput} onChangeText={setFilenAccountPasswordInput} style={filenAccountStyles.signInFieldInput} />
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={filenAccountPasswordVisible ? "Hide password" : "Show password"} accessibilityState={{ selected: filenAccountPasswordVisible }} onPress={() => setFilenAccountPasswordVisible((visible) => !visible)} disabled={filenAccountBusy} style={filenAccountStyles.signInPasswordToggle}>
                <Ionicons name={filenAccountPasswordVisible ? "eye-off-outline" : "eye-outline"} size={24} color="#9AA0A6" />
              </Pressable>
            </View>
            <View style={filenAccountStyles.signInFieldCard}>
              <View style={filenAccountStyles.signInFieldContent}>
                <Text style={filenAccountStyles.signInFieldLabel}>2FA code</Text>
                <TextInput accessibilityLabel="Optional Filen two-factor code" autoCapitalize="none" autoCorrect={false} keyboardType="number-pad" keyboardAppearance="dark" maxLength={12} placeholder="Only if two-factor is on" placeholderTextColor="#9AA0A6" editable={!filenAccountBusy} value={filenAccountTwoFactorInput} onChangeText={setFilenAccountTwoFactorInput} style={filenAccountStyles.signInFieldInput} />
              </View>
            </View>
            {filenAccountError ? <Text style={filenAccountStyles.signInError}>{filenAccountError}</Text> : null}
            <Pressable accessibilityRole="button" style={[filenAccountStyles.signInSubmit, (!filenAccountEmailInput.trim() || !filenAccountPasswordInput || filenAccountBusy) && filenAccountStyles.signInSubmitDisabled]} onPress={() => { void runFilenAccountSignIn(); }} disabled={filenAccountBusy || !filenAccountEmailInput.trim() || !filenAccountPasswordInput}>
              {filenAccountBusy ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
              <Text style={filenAccountStyles.signInSubmitText}>{filenAccountBusy ? `Signing in… ${filenSignInElapsedSeconds} s` : "Sign in"}</Text>
            </Pressable>
            <Text style={filenAccountStyles.signInNote}>Your password is never stored. Signing in can take a few minutes on this phone, so please keep the app open.</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </View> : null}
    </SafeAreaView></Modal>
    <Modal visible={showExtensionRegistry} animationType="slide" onRequestClose={closeExtensionRegistry}>
      <SafeAreaView style={styles.registryScreen} edges={["top", "left", "right", "bottom"]}>
        <View style={styles.registryHeader}><Pressable onPress={closeExtensionRegistry} style={styles.registryBack}><Ionicons name="arrow-back" size={23} color={C.text} /></Pressable><Text style={styles.registryTitle}>File extensions</Text></View>
        <FlatList data={[...data.settings.extensions].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))} keyExtractor={(item) => item} contentContainerStyle={styles.registryList} renderItem={({ item }) => { const selected = selectedExtensions.includes(item); return <Pressable onPress={() => setSelectedExtensions((current) => selected ? current.filter((value) => value !== item) : [...current, item])} style={[styles.registryRow, selected && styles.registryRowSelected]}><Text style={styles.registryRowText}>{item.toUpperCase()}</Text>{selected ? <Ionicons name="checkmark" size={19} color={C.blue} /> : null}</Pressable>; }} ListEmptyComponent={<Text style={styles.registryEmpty}>No extensions in the list.</Text>} />
        <View style={styles.registryBottom}><Pressable onPress={() => { setRegistryAddText(""); setRegistryError(""); setShowAddExtension(true); }}><Text style={styles.registryAction}>ADD</Text></Pressable><Pressable disabled={!selectedExtensions.length} onPress={removeRegistryExtensions}><Text style={[styles.registryAction, !selectedExtensions.length && styles.registryActionDisabled]}>REMOVE</Text></Pressable><Pressable accessibilityLabel="Restore default extensions" onPress={restoreDefaultExtensions} style={styles.registryRestore}><Ionicons name="refresh-outline" size={20} color={C.blue} /></Pressable></View>
        <Modal visible={showAddExtension} transparent animationType="fade" onRequestClose={() => setShowAddExtension(false)}>
          <View style={styles.registryDialogBackdrop}><View style={styles.registryDialog}><Text style={styles.registryDialogTitle}>Add extension</Text><TextInput value={registryAddText} onChangeText={(value) => { setRegistryAddText(value); setRegistryError(""); }} placeholder="e.g. mp4" placeholderTextColor={C.tertiary} autoCapitalize="none" autoCorrect={false} maxLength={12} style={styles.registryInput} onSubmitEditing={addRegistryExtension} /><Text style={styles.registryDialogHint}>Use 1–12 letters or digits; do not include a dot.</Text>{registryError ? <Text style={styles.registryError}>{registryError}</Text> : null}<View style={styles.registryDialogActions}><Pressable onPress={() => setShowAddExtension(false)}><Text style={styles.registryCancel}>Cancel</Text></Pressable><Pressable onPress={addRegistryExtension}><Text style={styles.registryAction}>Add</Text></Pressable></View></View></View>
        </Modal>
      </SafeAreaView>
    </Modal>
    </SafeAreaView>
    {showRecycleBin ? <SafeAreaView style={[styles.registryScreen, styles.recycleBinOverlay]} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.recycleBinHeader}><Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={closeRecycleBin} style={styles.registryBack}><Ionicons name="arrow-back" size={23} color={C.text} /></Pressable><Text numberOfLines={1} style={[styles.registryTitle, { flex: 1 }]}>Recycle bin</Text><Pressable accessibilityRole="button" accessibilityLabel="Empty bin" disabled={!data.recycleBin.length || recycleBinBusy || recycleBinChecking} onPress={() => setRecycleBinConfirm("all")}><Text style={[styles.recycleBinHeaderAction, (!data.recycleBin.length || recycleBinBusy || recycleBinChecking) && styles.recycleBinDisabled]}>EMPTY BIN</Text></Pressable></View>
      {recycleBinNotice ? <Text style={styles.recycleBinNotice}>{recycleBinNotice}</Text> : null}
      {recycleBinChecking ? <View style={styles.recycleBinEmpty}><ActivityIndicator color={C.blue} /></View> : data.recycleBin.length ? <FlatList data={[...data.recycleBin].sort((a, b) => b.deletedAt - a.deletedAt)} keyExtractor={(entry) => entry.binnedPath} contentContainerStyle={[styles.recycleBinList, recycleBinSelectedPaths.length > 0 && styles.recycleBinListSelected]} renderItem={({ item }) => { const selected = recycleBinSelectedPaths.includes(item.binnedPath); return <View style={[styles.recycleBinRow, selected && styles.recycleBinRowSelected]}><Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={() => { if (recycleBinLongPressPathsRef.current.delete(item.binnedPath)) return; toggleRecycleBinSelection(item.binnedPath); }} onLongPress={() => { recycleBinLongPressPathsRef.current.add(item.binnedPath); toggleRecycleBinSelection(item.binnedPath); }} onPressOut={() => { if (recycleBinLongPressPathsRef.current.has(item.binnedPath)) setTimeout(() => recycleBinLongPressPathsRef.current.delete(item.binnedPath), 0); }} delayLongPress={380} style={styles.recycleBinRowMain}><View style={styles.recycleBinThumbnail}><Ionicons name="film-outline" size={29} color="#B8B8BD" /></View><View style={styles.recycleBinTextBlock}><Text numberOfLines={1} style={[styles.recycleBinTitle, lexendLoaded ? videoListStyles.regularFont : null]}>{fileNameWithoutFinalExtension(item.originalName)}</Text><Text numberOfLines={1} style={[styles.recycleBinDeleted, lexendLoaded ? videoListStyles.regularFont : null]}>Deleted {relativePlayed(item.deletedAt, recycleBinNow)}</Text><Text numberOfLines={1} style={[styles.recycleBinSize, lexendLoaded ? videoListStyles.regularFont : null]}>{item.size > 0 ? formatRecycleBinSize(item.size) : "— MB"}</Text><Text numberOfLines={1} ellipsizeMode="head" style={[styles.recycleBinPath, lexendLoaded ? videoListStyles.regularFont : null]}>{parentDirectoryPath(item.originalPath)}</Text></View></Pressable><Pressable accessibilityRole="button" accessibilityLabel={`${selected ? "Deselect" : "Select"} ${item.originalName}`} accessibilityState={{ selected }} onPress={() => toggleRecycleBinSelection(item.binnedPath)} style={styles.recycleBinKebab}><MCI name="dots-vertical" size={24} color={selected ? C.blue : C.secondary} /></Pressable></View>; }} /> : <View style={styles.recycleBinEmpty}><Text style={styles.registryEmpty}>The recycle bin is empty</Text></View>}
      {recycleBinSelectedPaths.length > 0 ? <View style={styles.recycleBinBottomBar}><View style={styles.recycleBinActions}><Pressable accessibilityRole="button" accessibilityLabel="Select all" disabled={recycleBinBusy || recycleBinChecking} onPress={() => setRecycleBinSelectedPaths(data.recycleBin.map((entry) => entry.binnedPath))} style={styles.recycleBinActionButton}><Ionicons name="checkbox-outline" size={23} color={C.text} /></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Restore" disabled={recycleBinBusy || recycleBinChecking || busy} onPress={() => void restoreSelectedRecycleBinEntries()} style={styles.recycleBinActionButton}><MCI name="restore" size={23} color={C.text} /></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Delete forever" disabled={recycleBinBusy || recycleBinChecking || busy} onPress={() => setRecycleBinConfirm("selected")} style={styles.recycleBinActionButton}><Ionicons name="trash-outline" size={23} color={C.red} /></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Clear selection" onPress={() => setRecycleBinSelectedPaths([])} style={styles.recycleBinActionButton}><Ionicons name="close" size={23} color={C.text} /></Pressable></View><Text style={styles.bottomCount}>{recycleBinSelectedPaths.length} selected</Text></View> : null}
      {recycleBinBusy ? <View pointerEvents="none" style={styles.recycleBinBusyOverlay}><ActivityIndicator color={C.blue} /></View> : null}
      {recycleBinConfirm ? <View style={styles.recycleBinConfirmBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={() => setRecycleBinConfirm(null)} /><View style={styles.registryDialog}><Text style={styles.registryDialogTitle}>{recycleBinConfirm === "all" ? "Permanently delete everything in the recycle bin? This can't be undone." : `Delete ${recycleBinSelectedPaths.length} ${recycleBinSelectedPaths.length === 1 ? "video" : "videos"} permanently? This can't be undone.`}</Text><View style={styles.recycleBinConfirmActions}><Pressable onPress={() => setRecycleBinConfirm(null)}><Text style={styles.recycleBinCancel}>Cancel</Text></Pressable><Pressable onPress={() => { const targets = recycleBinConfirm === "all" ? data.recycleBin : data.recycleBin.filter((entry) => recycleBinSelectedPaths.includes(entry.binnedPath)); void deleteRecycleBinEntries(targets); }}><Text style={styles.recycleBinDelete}>DELETE</Text></Pressable></View></View></View> : null}
    </SafeAreaView> : null}
    {onlineOpen && onlineEntries ? <OnlineLibraryScreen ref={onlineRef} entries={onlineEntries} onChange={changeOnline} onClose={() => setOnlineOpen(false)} onPlay={playSaved} onOpenPage={setBrowserUrl} onAddLink={() => { setStreamUrl(""); setStreamError(""); setStreamOpen(true); }} onSettings={() => { setDraft(data.settings); setSettingsDiagnosticsExpanded(false); setShowSettings(true); }} onDownloads={() => setDownloadsOpen(true)} onDownload={(entry) => { if (entry.url) void downloads.start({ ...entry, url: entry.url }); }} folderStyles={{ ...folderListStyles, font: lexendLoaded ? videoListStyles.regularFont : null }} /> : null}
    {downloadsOpen && !selectedVideo ? <DownloadsScreen downloads={downloads} onClose={() => setDownloadsOpen(false)} onPlay={(item) => playStream(`file://${item.path.split("/").map(encodeURIComponent).join("/")}`, {}, item.name)} /> : null}
    {pendingSave && onlineEntries ? <OnlinePicker folderStyles={{ ...folderListStyles, font: lexendLoaded ? videoListStyles.regularFont : null }} title="Save" actionLabel="ADD HERE" entries={onlineEntries} onChange={changeOnline} onPick={storeSave} onCancel={() => setPendingSave(null)} /> : null}
    {browserUrl ? <WebVideoBrowserScreen ref={browserRef} url={browserUrl} onClose={() => setBrowserUrl(null)} onVideoFound={playBrowserVideo} /> : null}
    {selectedVideo && playerPrefsReady ? <PlayerModal key={playerComponentKey ?? selectedVideo.id} video={selectedVideo} resumeAt={isExternalVideo(selectedVideo) ? 0 : data.progress[selectedVideo.id] ?? 0} playlist={playerPlaylist} playerLoop={playerLoop} setPlayerLoop={setPlayerLoop} playerShuffle={playerShuffle} setPlayerShuffle={setPlayerShuffle} isInPictureInPicture={playerInPictureInPicture} onPiPSignal={reportPlayerPipSignal} portraitTopInset={portraitStatusInset} onClose={closePlayer} onSelect={selectPlayerVideo} onProgress={persistProgress} onPlaybackStarted={markPlayed} onTapDiagnostic={setLastPlayerTap} onSave={requestSave} onDownload={(video) => void downloads.start({ ...streamSources.get(video.id), name: video.filename, url: video.uri })} /> : null}
  </View>;
}

const filenAccountStyles = StyleSheet.create({
  firstSectionTitle: { marginTop: 0 },
  card: { height: 68, flexDirection: "row", alignItems: "center", gap: 10, marginTop: 16, marginHorizontal: 18, marginBottom: 12, paddingHorizontal: 18, borderRadius: 10, backgroundColor: tint("#1C1D20") },
  avatar: { width: 36, height: 36, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: "#2A8FBF" },
  avatarBand: { position: "absolute", top: 0, bottom: 0, width: 3 },
  cardText: { flex: 1, minWidth: 0, justifyContent: "center" },
  cardTitle: { color: "#FFFFFF", fontSize: 16, lineHeight: 20, fontWeight: "700", flexShrink: 1 },
  cardSubtitle: { color: "#9AA0A6", fontSize: 13, lineHeight: 17, marginTop: 1 },
  panel: { marginHorizontal: 18, marginBottom: 12, padding: 12, gap: 8, borderRadius: 10, backgroundColor: tint("#171719"), borderWidth: 1, borderColor: tint("#2A2A2E") },
  input: { minHeight: 44, borderWidth: 1, borderColor: tint("#2A2A2E"), borderRadius: 8, paddingHorizontal: 11, paddingVertical: 9, color: C.text, backgroundColor: tint("#101012") },
  error: { color: "#FF7A84", fontSize: 12, lineHeight: 17 },
  actions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 18, marginTop: 4 },
  restoreStatus: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 1 },
  signedInActionGroup: { flexDirection: "row", alignItems: "center", gap: 4 },
  restoreButton: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 2 },
  restoreButtonText: { fontSize: 12 },
  signOutButton: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 8 },
  signInButton: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 14, borderRadius: 8, backgroundColor: C.blue },
  signInText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  signInModalScreen: { backgroundColor: tint("#000000") },
  signInPage: { ...StyleSheet.absoluteFill, zIndex: 90, elevation: 90, backgroundColor: tint("#000000") },
  signInKeyboard: { flex: 1 },
  signInHeader: { height: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 16 },
  signInBackButton: { width: 48, height: 48, alignItems: "flex-start", justifyContent: "center" },
  signInHeaderTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "700", marginLeft: 8 },
  signInContent: { paddingHorizontal: 18, paddingTop: 24, paddingBottom: 32, gap: 12 },
  signInFieldCard: { height: 56, flexDirection: "row", alignItems: "center", paddingLeft: 14, paddingRight: 4, borderRadius: 10, backgroundColor: tint("#1C1D20") },
  signInFieldContent: { flex: 1, minWidth: 0, justifyContent: "center" },
  signInFieldLabel: { color: "#9AA0A6", fontSize: 12, lineHeight: 14 },
  signInFieldInput: { height: 24, marginTop: 1, padding: 0, color: "#FFFFFF", fontSize: 16, lineHeight: 20, includeFontPadding: false },
  signInPasswordToggle: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  signInError: { color: "#E5484D", fontSize: 13, lineHeight: 18 },
  signInSubmit: { height: 52, width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 8, borderRadius: 10, backgroundColor: ACCENT },
  signInSubmitDisabled: { opacity: 0.5 },
  signInSubmitText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  signInNote: { color: "#9AA0A6", fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 4 },
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.background },
  folderVideosLabel: { color: C.blue, fontSize: 11, fontWeight: "700", letterSpacing: 0.6, marginHorizontal: 18, marginTop: 12, marginBottom: 7 },
  header: { height: 62, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, gap: 7 },
  brandMark: { width: 32, height: 32, borderRadius: 11, backgroundColor: C.blueSoft, alignItems: "center", justifyContent: "center", marginRight: 3 },
  titleWrap: { flex: 1, minWidth: 0 }, screenTitle: { color: C.text, fontSize: 21, fontWeight: "700", letterSpacing: -0.4 }, headerCaption: { color: C.tertiary, fontSize: 11, marginTop: 1 },
  iconButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 14 },
  subhead: { height: 48, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, subheadText: { color: C.secondary, fontSize: 13, fontWeight: "600" },
  layoutButtons: { flexDirection: "row", backgroundColor: C.surface, padding: 3, borderRadius: 10 }, layoutButton: { width: 34, height: 29, alignItems: "center", justifyContent: "center", borderRadius: 7 }, layoutButtonOn: { backgroundColor: C.blueSoft },
  notice: { position: "absolute", zIndex: 30, top: 70, alignSelf: "center", marginHorizontal: 16, maxWidth: "90%", paddingHorizontal: 15, paddingVertical: 11, borderRadius: 14, backgroundColor: tint("#303034"), flexDirection: "row", alignItems: "center", gap: 8, elevation: 8 }, noticeText: { color: C.secondary, fontSize: 12, flex: 1 },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, paddingBottom: 45 }, emptyGlyph: { width: 84, height: 84, borderRadius: 27, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: "center", justifyContent: "center", marginBottom: 24 },
  emptyTitle: { color: C.text, fontSize: 22, fontWeight: "700", letterSpacing: -0.3, textAlign: "center" }, emptyBody: { maxWidth: 330, color: C.secondary, fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 10 }, permissionHint: { color: C.blue, textAlign: "center", fontSize: 12, marginTop: 14 }, secondaryScanButton: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, marginTop: 9, paddingHorizontal: 16 }, secondaryScanText: { color: C.blue, fontSize: 13, fontWeight: "600" },
  primaryButton: { minHeight: 48, paddingHorizontal: 20, borderRadius: 13, backgroundColor: C.blue, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 }, disabledButton: { opacity: 0.55 }, primaryButtonText: { color: "#fff", fontSize: 14, fontWeight: "700" }, supportCaption: { color: C.tertiary, fontSize: 11, marginTop: 13 }, center: { flex: 1, alignItems: "center", justifyContent: "center" },
  listContent: { paddingHorizontal: 16, paddingBottom: 54 }, listFill: { flexGrow: 1 }, emptyList: { flexGrow: 1, justifyContent: "center" }, gridRow: { gap: 12 },
  folderCard: { minHeight: 78, flex: 1, flexDirection: "row", alignItems: "center", gap: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, paddingVertical: 14 }, folderGridCard: { maxWidth: "49%", minHeight: 128, alignItems: "flex-start", backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 13, flexDirection: "column", gap: 9 }, folderGlyph: { width: 44, height: 44, borderRadius: 14, backgroundColor: C.blueSoft, alignItems: "center", justifyContent: "center", position: "relative" }, folderCountBadge: { position: "absolute", right: -5, top: -2, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: C.red, alignItems: "center", justifyContent: "center" }, folderCountText: { color: "#fff", fontSize: 9, fontWeight: "800" }, folderTitle: { color: C.text, fontSize: 14, fontWeight: "600", marginBottom: 3 }, folderMetaRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 3 }, folderCountLabel: { color: C.secondary, fontSize: 10 }, folderSizeChip: { overflow: "hidden", color: C.secondary, fontSize: 9, backgroundColor: C.chip, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6 }, folderPath: { color: C.tertiary, fontSize: 9, marginTop: 3 },
  rowTitle: { color: C.text, fontSize: 12, fontWeight: "600" }, rowDetail: { color: C.secondary, fontSize: 11, lineHeight: 16, marginTop: 3 }, videoRow: { minHeight: 86, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, paddingVertical: 11, gap: 12 }, listThumb: { width: 94, height: 62, backgroundColor: C.raised, borderRadius: 11, borderWidth: 1, borderColor: C.line, alignItems: "center", justifyContent: "center" },
  gridVideo: { width: "48%", marginBottom: 18 }, gridThumb: { aspectRatio: 1.55, backgroundColor: C.raised, borderRadius: 13, borderWidth: 1, borderColor: C.line, alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden" }, durationBadge: { position: "absolute", right: 6, bottom: 6, backgroundColor: "rgba(0,0,0,0.78)", paddingHorizontal: 6, paddingVertical: 3, borderRadius: 5 }, durationText: { color: "#fff", fontSize: 9, fontWeight: "600" }, lastDot: { position: "absolute", top: 7, left: 7, width: 8, height: 8, borderRadius: 6, backgroundColor: C.blue }, gridTitle: { color: C.text, fontSize: 12, lineHeight: 17, fontWeight: "600", marginTop: 8 }, gridMeta: { color: C.secondary, fontSize: 10, marginTop: 4 }, lastPlayed: { color: C.blue, fontWeight: "700" },
  noResults: { alignItems: "center", padding: 28, gap: 8 }, noResultsTitle: { color: C.text, fontSize: 15, fontWeight: "600", marginTop: 5 }, noResultsCopy: { color: C.secondary, fontSize: 12, textAlign: "center", lineHeight: 18, maxWidth: 280 },
  bottomBar: { position: "absolute", bottom: 0, left: 0, right: 0, minHeight: 68, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, backgroundColor: C.background, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, bottomCount: { color: C.text, fontSize: 12, fontWeight: "600" }, bottomCaption: { color: C.tertiary, fontSize: 10 }, refreshButton: { height: 38, paddingHorizontal: 13, borderRadius: 11, flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: C.blueSoft }, refreshText: { color: C.blue, fontSize: 12, fontWeight: "700" },
  modalScreen: { flex: 1, backgroundColor: C.background }, modalHeader: { height: 58, paddingHorizontal: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, modalTitle: { color: C.text, fontSize: 19, fontWeight: "700" }, modalContent: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 26, gap: 11 },
  modeLayoutRow: { flexDirection: "row", gap: 14, marginBottom: 8 }, modeLayoutColumn: { flex: 1, alignItems: "flex-start", gap: 7 }, sectionTitle: { color: C.secondary, fontSize: 11, fontWeight: "700", letterSpacing: 1, textTransform: "uppercase", marginTop: 5, marginBottom: 3 },
  sortGrid: { flexDirection: "row", flexWrap: "wrap", gap: 7 }, sortOption: { minWidth: "30%", flexGrow: 1, minHeight: 39, paddingHorizontal: 8, borderRadius: 10, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: "center", justifyContent: "center" }, sortOptionOn: { borderColor: C.blue, backgroundColor: C.blueSoft }, sortLabel: { color: C.secondary, fontSize: 11, fontWeight: "500" }, sortLabelOn: { color: C.blue, fontWeight: "700" }, directionRow: { flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap", marginBottom: 4 },
  disclosure: { minHeight: 39, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, checkGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 }, checkItem: { minWidth: "30%", flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 4 }, checkbox: { width: 17, height: 17, borderRadius: 5, borderWidth: 1, borderColor: C.tertiary, alignItems: "center", justifyContent: "center" }, checkboxOn: { borderColor: C.blue, backgroundColor: C.blue }, checkText: { color: C.secondary, fontSize: 11 },
  advancedBox: { backgroundColor: C.surface, borderRadius: 13, paddingHorizontal: 12, borderWidth: 1, borderColor: C.line }, toggleRow: { minHeight: 57, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, paddingVertical: 9 }, switch: { width: 37, height: 21, borderRadius: 12, backgroundColor: tint("#333840"), padding: 3, justifyContent: "center" }, switchOn: { backgroundColor: C.blue }, knob: { width: 15, height: 15, borderRadius: 8, backgroundColor: "#fff" }, knobOn: { alignSelf: "flex-end" }, capabilityNote: { color: C.tertiary, fontSize: 10, lineHeight: 15, paddingVertical: 9 },
  modalActions: { paddingHorizontal: 18, paddingVertical: 12, paddingBottom: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.line, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 10 }, cancelButton: { minHeight: 46, paddingHorizontal: 18, justifyContent: "center" }, cancelText: { color: C.secondary, fontSize: 13, fontWeight: "600" },
  playerHeader: { minHeight: 58, flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 8 }, playerInfo: { paddingHorizontal: 20, paddingTop: 22, gap: 7 }, playerMeta: { color: C.secondary, fontSize: 12 }, offlineNote: { color: C.secondary, fontSize: 11, marginTop: 12 }, playerActions: { flexDirection: "row", justifyContent: "center", gap: 32, marginTop: 26 }, skipButton: { width: 78, height: 62, alignItems: "center", justifyContent: "center", gap: 3 }, skipLabel: { color: C.secondary, fontSize: 9 },
  playerScreen: { flex: 1, backgroundColor: "#000", justifyContent: "center" }, sectionLabel: { height: 20, paddingHorizontal: 18, justifyContent: "center" }, sectionLabelText: { color: C.blue, fontSize: 10, fontWeight: "700", textTransform: "uppercase" }, pathBar: { position: "absolute", left: 0, right: 0, height: 40, paddingHorizontal: 16, backgroundColor: tint("#2A2A2E"), flexDirection: "row", alignItems: "center", gap: 12 }, pathText: { color: "#D8D8DC", flex: 1, minWidth: 0, fontSize: 13 }, unlockButton: { position: "absolute", width: 44, height: 44, zIndex: 5, alignItems: "center", justifyContent: "center" }, quickSpeedOverlay: { position: "absolute", top: 20, left: 0, right: 0, alignItems: "center", zIndex: 10 }, quickSpeedPanel: { backgroundColor: "rgba(0,0,0,0.7)", borderRadius: 20, alignItems: "stretch" }, quickSpeedExpanded: { paddingHorizontal: 10, paddingVertical: 4, gap: 4 }, quickSpeedCollapsed: { alignSelf: "center", paddingHorizontal: 14, paddingVertical: 8 }, quickSpeedTicks: { flexDirection: "row", alignItems: "center", height: 12 }, quickSpeedEdgeLabel: { width: 48 }, quickSpeedTickTrack: { flex: 1, height: 12, marginHorizontal: 4, position: "relative" }, quickSpeedTickLabel: { position: "absolute", top: 0, width: 40, marginLeft: -20, color: "#FFFFFF", fontSize: 10, lineHeight: 12, fontWeight: "400", textAlign: "center" }, quickSpeedTickActive: { color: C.blue, fontWeight: "500" }, quickSpeedSliderRow: { flexDirection: "row", alignItems: "center" }, quickSpeedEndLabel: { width: 48, color: "#FFFFFF", fontSize: 13, lineHeight: 14, fontWeight: "400", textAlign: "center" }, quickSpeedTrackArea: { flex: 1, height: 12, marginHorizontal: 4, justifyContent: "center", position: "relative" }, quickSpeedTrack: { position: "absolute", left: 0, right: 0, top: "50%", height: 4, marginTop: -2, borderRadius: 3, backgroundColor: "rgba(208,208,208,0.78)" }, quickSpeedDot: { position: "absolute", top: "50%", width: 5, height: 5, marginLeft: -2.5, marginTop: -2.5, borderRadius: 3, backgroundColor: "#FFFFFF" }, quickSpeedKnob: { position: "absolute", top: "50%", width: 12, height: 12, marginLeft: -6, marginTop: -6, borderRadius: 6, backgroundColor: C.blue }, quickSpeedCaptionRow: { minHeight: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 }, quickSpeedCaption: { color: "#FFFFFF", fontSize: 11, lineHeight: 13, fontWeight: "400" }, quickSpeedIcon: { width: 13, height: 9, flexDirection: "row", alignItems: "center", gap: 1 }, quickSpeedIconLeft: { width: 0, height: 0, borderLeftWidth: 6, borderTopWidth: 4.5, borderBottomWidth: 4.5, borderLeftColor: "rgba(216,216,220,0.62)", borderTopColor: "transparent", borderBottomColor: "transparent" }, quickSpeedIconRight: { width: 0, height: 0, borderLeftWidth: 6, borderTopWidth: 4.5, borderBottomWidth: 4.5, borderLeftColor: "#D8D8DC", borderTopColor: "transparent", borderBottomColor: "transparent" }, recycleBinOverlay: { ...StyleSheet.absoluteFill, zIndex: 80, elevation: 80 }, recycleBinHeader: { height: 58, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line }, recycleBinHeaderAction: { color: C.blue, fontSize: 12, fontWeight: "800", letterSpacing: 0.5 }, recycleBinDisabled: { opacity: 0.35 }, recycleBinNotice: { color: C.secondary, fontSize: 12, lineHeight: 17, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.surface }, recycleBinList: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 18 }, recycleBinListSelected: { paddingBottom: 90 }, recycleBinRow: { minHeight: 82, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, paddingVertical: 9 }, recycleBinRowSelected: { backgroundColor: ACCENT_SELECTED }, recycleBinRowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 11 }, recycleBinThumbnail: { width: 100, height: 58, flexShrink: 0, borderRadius: 6, backgroundColor: tint("#1C1C1E"), alignItems: "center", justifyContent: "center" }, recycleBinTextBlock: { flex: 1, minWidth: 0, justifyContent: "center" }, recycleBinTitle: { color: C.text, fontSize: 15, lineHeight: 20 }, recycleBinDeleted: { color: "#E6E6E6", fontSize: 12, lineHeight: 17 }, recycleBinSize: { alignSelf: "flex-start", color: "#D0D0D0", fontSize: 11, lineHeight: 15, marginTop: 2, backgroundColor: "#4A4A4C", paddingHorizontal: 6, borderRadius: 3 }, recycleBinPath: { color: C.secondary, fontSize: 11, lineHeight: 15, marginTop: 2 }, recycleBinKebab: { width: 38, height: 44, flexShrink: 0, alignItems: "center", justifyContent: "center" }, recycleBinEmpty: { flex: 1, alignItems: "center", justifyContent: "center" }, recycleBinBottomBar: { position: "absolute", bottom: 0, left: 0, right: 0, minHeight: 68, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, backgroundColor: C.background, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, recycleBinActions: { flexDirection: "row", alignItems: "center", gap: 1 }, recycleBinActionButton: { width: 40, height: 44, alignItems: "center", justifyContent: "center" }, recycleBinBusyOverlay: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.18)" }, recycleBinConfirmBackdrop: { ...StyleSheet.absoluteFill, zIndex: 100, justifyContent: "center", paddingHorizontal: 24, backgroundColor: "rgba(0,0,0,0.68)" }, recycleBinConfirmActions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 26, marginTop: 22 }, recycleBinCancel: { color: C.secondary, fontSize: 14, fontWeight: "700" }, recycleBinDelete: { color: C.red, fontSize: 14, fontWeight: "800", letterSpacing: 0.4 }, videoViewport: { backgroundColor: "#000", alignItems: "center", justifyContent: "center" }, videoView: { width: "100%", height: "100%" }, playerControls: { ...StyleSheet.absoluteFill, justifyContent: "space-between" }, playerError: { position: "absolute", left: 18, right: 18, top: "36%", padding: 15, borderRadius: 13, backgroundColor: "rgba(35, 18, 20, 0.96)", borderWidth: 1, borderColor: C.red }, playerErrorTitle: { color: "#fff", fontSize: 15, fontWeight: "700", marginBottom: 7 }, playerErrorCopy: { color: "#f3dfe1", fontSize: 11, lineHeight: 16, marginTop: 3 }, playerTop: { width: "100%", paddingHorizontal: 8, paddingBottom: 8, gap: 12 }, playerTitleRow: { width: "100%", minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }, topActions: { width: "100%", minHeight: 44, flexGrow: 0 }, topActionsContent: { flexDirection: "row", alignItems: "center", gap: 10, paddingRight: 8 }, playerActionButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center", position: "relative", overflow: "visible" }, playerActionCircle: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: tint("#1c1c1e") }, playerActionInactive: { opacity: 0.42 }, abActionGlyph: { alignItems: "center", justifyContent: "center" }, abActionText: { color: "#fff", fontSize: 17, lineHeight: 17, fontWeight: "700" }, speedActionText: { color: "#fff", fontSize: 22, fontWeight: "700" }, longPressTip: { position: "absolute", left: 0, top: 66, zIndex: 50, paddingHorizontal: 15, paddingVertical: 10, borderRadius: 8, backgroundColor: "#eef3e8", elevation: 8 }, longPressTipText: { color: tint("#202124"), fontSize: 14, fontWeight: "500" }, playerTitle: { flex: 1, minWidth: 0, color: "#fff", fontSize: 14, fontWeight: "600" }, quickActions: { alignItems: "center", gap: 18, paddingHorizontal: 18, paddingVertical: 10 }, quickAction: { alignItems: "center", width: 66, gap: 5 }, actionCircle: { width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(40,40,44,0.92)", alignItems: "center", justifyContent: "center" }, actionActive: { backgroundColor: C.blue }, actionGlyph: { color: "#fff", fontSize: 12, fontWeight: "700" }, actionLabel: { color: "#fff", fontSize: 9 }, playerBottom: { width: "100%", paddingHorizontal: 12, paddingBottom: 18, gap: 12 }, seekRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 18 }, seekTime: { color: "#fff", fontSize: 16, minWidth: 54, textAlign: "center", fontVariant: ["tabular-nums"] }, transportRow: { width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 }, transportLeft: { justifyContent: "center", alignItems: "flex-start" }, transportCenter: { flex: 1, flexDirection: "row", alignItems: "center", gap: 4, justifyContent: "center" }, transportRight: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10 }, transportButton: { width: 32, height: 44, alignItems: "center", justifyContent: "center" }, zoomGlyphFrame: { width: 30, height: 24, borderRadius: 4, borderWidth: 2, borderColor: "#fff", alignItems: "center", justifyContent: "center" }, thumbImage: { ...StyleSheet.absoluteFill, width: "100%", height: "100%", resizeMode: "cover" }, progressTrack: { position: "absolute", bottom: 0, left: 0, right: 0, height: 3, backgroundColor: "rgba(255,255,255,0.35)" }, progressValue: { height: "100%", backgroundColor: C.blue }, selectedItem: { backgroundColor: ACCENT_SELECTED }, finishedBadge: { position: "absolute", top: 6, left: 6, backgroundColor: C.blue, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 3 }, newBadge: { position: "absolute", top: 3, left: 3, zIndex: 2, elevation: 2, backgroundColor: C.red, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 }, newBadgeText: { color: "#fff", fontSize: 8, fontWeight: "800" }, newBadgeTextLarge: { color: "#fff", fontSize: 11, fontWeight: "800" }, playButton: { width: 54, height: 54, borderRadius: 28, backgroundColor: C.blue, alignItems: "center", justifyContent: "center" }, loopOne: { position: "absolute", color: "#fff", fontSize: 10, fontWeight: "700", right: 0, top: 0 }, loopActionGlyph: { width: 34, height: 34, position: "relative", alignItems: "center", justifyContent: "center" }, playerHint: { position: "absolute", alignSelf: "center", top: "48%", backgroundColor: "rgba(0,0,0,0.75)", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18 }, playerHintText: { color: "#fff", fontSize: 12 }, sideSeekIndicator: { position: "absolute", top: "50%", width: 64, height: 56, marginTop: -28, alignItems: "center", justifyContent: "flex-start", transform: [{ translateX: -32 }, { translateY: 2 }], zIndex: 40 }, sideSeekIcon: { textShadowColor: "rgba(0,0,0,0.35)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 }, sideSeekLabel: { color: "#FFFFFF", fontSize: 18, lineHeight: 22, fontWeight: "400", marginTop: 12, textShadowColor: "rgba(0,0,0,0.35)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 }, abPanel: { position: "absolute", zIndex: 20, right: 16, bottom: 115, width: 245, padding: 13, borderRadius: 14, backgroundColor: "rgba(25,25,27,0.97)" }, zoomPanel: { position: "absolute", zIndex: 21, right: 16, bottom: 115, width: 245, padding: 13, borderRadius: 14, backgroundColor: "rgba(25,25,27,0.97)" }, zoomChoices: { flexDirection: "row", justifyContent: "space-between", gap: 6, marginTop: 12 }, zoomChoice: { flex: 1, paddingVertical: 9, alignItems: "center", borderRadius: 8, backgroundColor: C.raised }, abHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, abTitle: { color: "#fff", fontWeight: "700" }, abButtons: { flexDirection: "row", alignItems: "center", justifyContent: "space-around", marginTop: 12 }, abButton: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 9, backgroundColor: C.raised }, abText: { color: "#fff", fontSize: 12, fontWeight: "600" }, speedLayer: { ...StyleSheet.absoluteFill, zIndex: 30, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(0,0,0,0.48)", paddingHorizontal: 28 }, speedPanel: { padding: 19, borderRadius: 18, backgroundColor: tint("#202024"), gap: 12 }, speedTitle: { color: "#fff", fontSize: 16, fontWeight: "700" }, speedValue: { color: C.blue, fontSize: 22, fontWeight: "700", textAlign: "center" }, speedChips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 7 }, speedChip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: C.chip }, speedChipOn: { backgroundColor: C.blue }, speedChipText: { color: "#fff", fontSize: 11 }, resetSpeed: { color: C.blue, textAlign: "center", fontWeight: "600", paddingVertical: 4 },
  extensionInputRow: { flexDirection: "row", gap: 8, marginTop: 5, marginBottom: 8 }, textInput: { minHeight: 46, flex: 1, borderRadius: 11, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, color: C.text, paddingHorizontal: 12, fontSize: 13 }, addButton: { paddingHorizontal: 14, borderRadius: 11, backgroundColor: C.blue, flexDirection: "row", alignItems: "center", gap: 4 }, addButtonText: { color: "#fff", fontWeight: "700", fontSize: 12 }, extensionChips: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 18 }, extensionChip: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 7, paddingHorizontal: 9, borderRadius: 10, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }, extensionText: { color: C.text, fontSize: 11, fontWeight: "600" }, settingsContent: { paddingBottom: 26 }, settingsSectionTitle: { color: C.secondary, fontSize: 12, fontWeight: "600", letterSpacing: 1, textTransform: "uppercase", marginTop: 24, marginBottom: 8, paddingHorizontal: 16 }, settingsSectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 24, marginBottom: 8, paddingHorizontal: 16 }, settingsSectionHeading: { color: C.secondary, fontSize: 12, fontWeight: "600", letterSpacing: 1, textTransform: "uppercase" }, settingsRow: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 12, marginLeft: 16, paddingRight: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tint("#2A2A2E") }, settingsToggleRow: { minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginLeft: 16, paddingRight: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tint("#2A2A2E") }, settingsRowTitle: { color: "#FFFFFF", fontSize: 16, lineHeight: 21, fontWeight: "400" }, settingsRowDetail: { color: "#8D8D93", fontSize: 13, lineHeight: 18, marginTop: 3 }, settingsInfoRow: { color: "#8D8D93", fontSize: 13, lineHeight: 18, marginLeft: 16, paddingRight: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tint("#2A2A2E") }, settingsSummaryText: { flex: 1, color: "#8D8D93", fontSize: 13, lineHeight: 18 }, settingsActionText: { color: ACCENT, fontSize: 14, fontWeight: "600" }, settingsTextActionHitArea: { minHeight: 40, justifyContent: "center", paddingLeft: 12, paddingRight: 2 }, settingsChevronExpanded: { transform: [{ rotate: "90deg" }] }, settingsDiagnosticContent: { paddingHorizontal: 16, paddingBottom: 8 }, settingsDiagnosticLabel: { color: "#8D8D93", fontSize: 13, lineHeight: 18, fontWeight: "600", marginTop: 8 }, settingsDiagnosticLine: { color: "#8D8D93", fontSize: 13, lineHeight: 18 }, settingsDiagnosticGroup: { marginTop: 4 }, settingsFooterNote: { color: "#8D8D93", fontSize: 13, lineHeight: 18, marginTop: 24, marginHorizontal: 16 },
  viewBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.68)", justifyContent: "center", alignItems: "center", padding: 18 },
  viewCard: { width: "100%", maxWidth: 560, maxHeight: "92%", backgroundColor: tint("#2A2A2C"), borderRadius: 22, overflow: "hidden" },
  viewContent: { paddingHorizontal: 12, paddingTop: 20, paddingBottom: 14 }, viewModeLayout: { flexDirection: "row", gap: 8, alignItems: "stretch", paddingBottom: 17, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.25)" },
  viewGroup: { flex: 1 }, modeGroup: { flex: 3, minWidth: 0 }, layoutGroup: { flex: 2, minWidth: 0 }, viewHeading: { color: "#fff", fontSize: 16, fontWeight: "600", marginBottom: 11, letterSpacing: 0, textTransform: "none" }, iconOptions: { flexDirection: "row", flexWrap: "nowrap", gap: 2 }, iconOption: { flex: 1, minWidth: 0, alignItems: "center", gap: 4, paddingVertical: 3 }, iconOptionText: { color: C.secondary, fontSize: 9, textAlign: "center", flexShrink: 0 }, allFoldersGlyph: { width: 25, height: 25, alignItems: "center", justifyContent: "center" }, allFoldersGlyphText: { position: "absolute", bottom: 2, right: -6, backgroundColor: C.background, fontSize: 6, fontWeight: "800", paddingHorizontal: 1 }, optionSelected: { color: C.blue, fontWeight: "700" }, verticalDivider: { width: StyleSheet.hairlineWidth, backgroundColor: "rgba(255,255,255,0.25)", marginVertical: 3 },
  viewSection: { paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.25)" }, sortIconGrid: { width: "100%", flexDirection: "row", flexWrap: "wrap", rowGap: 11 }, sortIconOption: { width: "20%", minHeight: 50, alignItems: "center", justifyContent: "center", gap: 4 }, sortIconLabel: { color: C.secondary, fontSize: 9, textAlign: "center" }, directionControl: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 }, directionCaption: { color: C.secondary, fontSize: 11 }, segmented: { flex: 1, flexDirection: "row", borderRadius: 10, backgroundColor: "rgba(0,0,0,0.22)", padding: 3 }, segment: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 32, borderRadius: 8, paddingHorizontal: 4 }, segmentOn: { backgroundColor: accentAlpha(0.16), borderWidth: 1, borderColor: C.blue }, segmentText: { color: C.secondary, fontSize: 9 },
  advancedRows: { paddingTop: 4 }, advancedDisclosure: { marginTop: 16, paddingTop: 15, minHeight: 55, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.25)" }, viewFooter: { minHeight: 61, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 26, paddingHorizontal: 22, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)" }, viewCancel: { color: "#fff", fontWeight: "700", fontSize: 14 }, viewDone: { color: C.blue, fontWeight: "700", fontSize: 14 },
  sortGlyphRow: { flexDirection: "row", alignItems: "center", gap: 1, height: 24 }, sortGlyphText: { fontSize: 14, fontWeight: "800", letterSpacing: -0.5 }, sortGlyphStack: { width: 24, height: 24, alignItems: "center", justifyContent: "center" }, glyphPlayOverlay: { position: "absolute", right: -1, bottom: -1, backgroundColor: tint("#2A2A2C"), borderRadius: 6 }, hdGlyph: { width: 25, height: 19, borderWidth: 1.4, borderRadius: 5, alignItems: "center", justifyContent: "center" }, hdGlyphText: { fontSize: 11, fontWeight: "800" }, frameRateGlyph: { height: 24, alignItems: "center", justifyContent: "center" }, frameBars: { height: 7, flexDirection: "row", alignItems: "flex-end", gap: 2, marginTop: -2 }, frameBar: { width: 3, borderRadius: 1 }, advancedLabel: { fontWeight: "400" },
  registryScreen: { flex: 1, backgroundColor: C.background }, registryHeader: { height: 58, flexDirection: "row", alignItems: "center", gap: 15, paddingHorizontal: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line }, registryBack: { width: 40, height: 42, alignItems: "flex-start", justifyContent: "center" }, registryTitle: { color: C.text, fontSize: 20, fontWeight: "700" }, registryList: { paddingBottom: 8 }, registryRow: { height: 54, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, paddingHorizontal: 16 }, registryRowSelected: { backgroundColor: accentAlpha(0.18) }, registryRowText: { color: C.text, fontSize: 18, fontWeight: "500", letterSpacing: 0.25, flex: 1 }, registryEmpty: { color: C.secondary, textAlign: "center", marginTop: 45 }, registryBottom: { minHeight: 66, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, flexDirection: "row", alignItems: "center", justifyContent: "space-around", paddingHorizontal: 25 }, registryAction: { color: C.blue, fontSize: 13, fontWeight: "800", letterSpacing: 0.5, textTransform: "uppercase" }, registryActionDisabled: { opacity: 0.35 }, registryRestore: { width: 44, height: 44, alignItems: "center", justifyContent: "center" }, registryDialogBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.68)", justifyContent: "center", paddingHorizontal: 24 }, registryDialog: { backgroundColor: tint("#252529"), borderRadius: 18, padding: 20 }, registryDialogTitle: { color: "#fff", fontSize: 18, fontWeight: "700", marginBottom: 14 }, registryInput: { minHeight: 46, borderRadius: 10, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, color: C.text, paddingHorizontal: 12, fontSize: 15 }, registryDialogHint: { color: C.secondary, fontSize: 11, marginTop: 8 }, registryError: { color: "#ff747f", fontSize: 12, marginTop: 8 }, registryDialogActions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 24, marginTop: 22 }, registryCancel: { color: "#fff", fontSize: 14, fontWeight: "700", textTransform: "capitalize" },
  transferModalBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "rgba(0,0,0,0.68)" }, transferDialog: { width: "85%", maxWidth: 360, padding: 22, borderRadius: 12, backgroundColor: tint("#121212") }, transferDialogTitle: { color: "#fff", fontSize: 18, fontWeight: "700" }, transferDialogCopy: { color: C.secondary, fontSize: 14, lineHeight: 20, marginTop: 12 }, transferConflictActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6, marginTop: 20 }, transferDialogButton: { minWidth: 82, minHeight: 42, paddingHorizontal: 10, alignItems: "center", justifyContent: "center" }, transferDialogButtonText: { color: C.blue, fontSize: 13, fontWeight: "700" }, transferProgressDialog: { width: "85%", maxWidth: 360, padding: 22, borderRadius: 12, backgroundColor: tint("#121212") }, transferProgressTitle: { color: "#fff", fontSize: 18, fontWeight: "600" }, transferProgressName: { color: C.secondary, fontSize: 14, marginTop: 13 }, transferProgressMeta: { color: C.secondary, fontSize: 13, marginTop: 8 }, transferProgressTrack: { height: 6, overflow: "hidden", borderRadius: 3, backgroundColor: tint("#2A2A2E"), marginTop: 14 }, transferProgressValue: { height: "100%", backgroundColor: C.blue }, transferCancelButton: { minHeight: 42, minWidth: 64, alignSelf: "flex-end", alignItems: "center", justifyContent: "center", marginTop: 12, paddingHorizontal: 8 }, transferCancelText: { color: C.blue, fontSize: 13, fontWeight: "700", letterSpacing: 0.4 },
  transferCard: { flexDirection: "row", alignItems: "center", gap: 11, padding: 13, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, marginBottom: 8 }, transferIcon: { width: 37, height: 37, borderRadius: 12, backgroundColor: C.blueSoft, alignItems: "center", justifyContent: "center" }, outlineButton: { paddingHorizontal: 13, height: 34, justifyContent: "center", borderRadius: 9, borderWidth: 1, borderColor: C.blue }, outlineText: { color: C.blue, fontSize: 11, fontWeight: "700" }, privacyCard: { flexDirection: "row", gap: 9, alignItems: "center", padding: 12, marginTop: 7, backgroundColor: C.blueSoft, borderRadius: 12 }, privacyCopy: { flex: 1, color: C.secondary, fontSize: 11, lineHeight: 16 },
});
