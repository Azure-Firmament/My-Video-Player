import { requireNativeModule, requireNativeViewManager } from "expo-modules-core";
import type { ComponentType, Ref } from "react";
import type { StyleProp, ViewStyle } from "react-native";

export type FoundVideo = { url: string; referer: string; userAgent: string; cookie: string; title: string; page: string };
export type BrowserPageState = { url: string; canGoBack: boolean; loading: boolean };
export type WebVideoBrowserHandle = { goBack: () => Promise<void>; reload: () => Promise<void> };

type WebVideoBrowserProps = {
  ref?: Ref<WebVideoBrowserHandle>;
  url: string;
  desktop?: boolean;
  style?: StyleProp<ViewStyle>;
  onVideoFound: (event: { nativeEvent: FoundVideo }) => void;
  onPageState: (event: { nativeEvent: BrowserPageState }) => void;
};

export const WebVideoBrowserView: ComponentType<WebVideoBrowserProps> = requireNativeViewManager("WebVideoBrowser");

export const videoThumbnail = (url: string, headers: Record<string, string>): Promise<string> =>
  requireNativeModule<{ thumbnail: (url: string, headers: Record<string, string>) => Promise<string> }>("WebVideoBrowser").thumbnail(url, headers);

type Downloader = {
  startDownload: (id: string, url: string, headers: Record<string, string>, path: string, stream: boolean) => void;
  planStream: (url: string, headers: Record<string, string>) => Promise<{ size: number; extension: string; error: string }>;
  pauseDownload: (id: string) => void;
  downloadState: (id: string, path: string) => { status: "progress" | "paused" | "done" | "failed"; error: string; received: number; total: number };
  cancelDownload: (id: string, path: string) => void;
  storageRoot: () => string;
};
export const downloader = () => requireNativeModule<Downloader>("WebVideoBrowser");
