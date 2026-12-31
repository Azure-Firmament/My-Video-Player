import { Ionicons } from "@expo/vector-icons";
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ACCENT, tint } from "@/lib/theme";

import { WebVideoBrowserView, type BrowserPageState, type FoundVideo, type WebVideoBrowserHandle } from "@/modules/web-video-browser";

export type WebVideoBrowserScreenHandle = { handleBack: () => void };

export function WebVideoBrowserScreen({ ref, url, onClose, onVideoFound }: { ref?: Ref<WebVideoBrowserScreenHandle>; url: string; onClose: () => void; onVideoFound: (video: FoundVideo) => void }) {
  const browser = useRef<WebVideoBrowserHandle>(null);
  const [page, setPage] = useState<BrowserPageState>({ url, canGoBack: false, loading: true });
  const [desktop, setDesktop] = useState(false);
  const goBack = () => {
    if (page.canGoBack) void browser.current?.goBack();
    else onClose();
  };
  useImperativeHandle(ref, () => ({ handleBack: goBack }));
  return (
    <SafeAreaView style={styles.screen} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} style={styles.button}><Ionicons name="arrow-back" size={22} color="#EEEEEE" /></Pressable>
        <Text numberOfLines={1} style={styles.address}>{page.url.replace(/^https?:\/\//, "")}</Text>
        {page.loading ? <ActivityIndicator size="small" color={ACCENT} /> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={desktop ? "Switch to mobile site" : "Switch to desktop site"} onPress={() => setDesktop((value) => !value)} style={styles.button}><Ionicons name={desktop ? "phone-portrait-outline" : "desktop-outline"} size={20} color="#EEEEEE" /></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Reload" onPress={() => void browser.current?.reload()} style={styles.button}><Ionicons name="refresh" size={21} color="#EEEEEE" /></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.button}><Ionicons name="close" size={23} color="#EEEEEE" /></Pressable>
      </View>
      <WebVideoBrowserView ref={browser} url={url} desktop={desktop} style={styles.web} onPageState={(event) => setPage(event.nativeEvent)} onVideoFound={(event) => onVideoFound(event.nativeEvent)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, zIndex: 90, elevation: 90, backgroundColor: tint("#000000") },
  header: { height: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 4 },
  button: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  address: { flex: 1, color: "#8D8D93", fontSize: 13, marginHorizontal: 4 },
  web: { flex: 1 },
});
