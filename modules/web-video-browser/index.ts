import { requireNativeViewManager } from "expo-modules-core";
import type { ComponentType, Ref } from "react";
import type { StyleProp, ViewStyle } from "react-native";

export type FoundVideo = { url: string; referer: string; userAgent: string; cookie: string; title: string };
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
