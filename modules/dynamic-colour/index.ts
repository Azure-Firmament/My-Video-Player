import { requireNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

export type DynamicColourState = { supported: boolean; enabled: boolean; accent: string; accentSoft: string; secondary: string };
type DynamicColour = { read: () => DynamicColourState; setEnabled: (enabled: boolean) => void; restart: () => void };

let nativeModule: DynamicColour | null = null;
if (Platform.OS === "android") {
  try {
    nativeModule = requireNativeModule<DynamicColour>("DynamicColour");
  } catch {
    nativeModule = null;
  }
}

export default nativeModule;
