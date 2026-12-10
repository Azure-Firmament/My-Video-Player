import { Buffer } from "buffer";
import { NativeModule, requireNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

declare class NativePbkdf2 extends NativeModule {
  pbkdf2Sha512(passwordBase64: string, saltBase64: string, iterations: number, keyLengthBytes: number): Promise<string>;
}

let cachedNativeModule: NativePbkdf2 | null | undefined;

function nativeModuleIfAvailable(): NativePbkdf2 | null {
  if (Platform.OS !== "android") return null;
  if (cachedNativeModule !== undefined) return cachedNativeModule;
  try {
    cachedNativeModule = requireNativeModule<NativePbkdf2>("NativePbkdf2");
  } catch {
    cachedNativeModule = null;
  }
  return cachedNativeModule;
}

export function isAvailable(): boolean {
  return nativeModuleIfAvailable() !== null;
}

export async function pbkdf2Sha512Native(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  keyLengthBytes: number,
): Promise<Uint8Array> {
  const nativeModule = nativeModuleIfAvailable();
  if (!nativeModule) throw new Error("Native PBKDF2 is unavailable");
  try {
    const resultBase64 = await nativeModule.pbkdf2Sha512(
      Buffer.from(password).toString("base64"),
      Buffer.from(salt).toString("base64"),
      iterations,
      keyLengthBytes,
    );
    return Uint8Array.from(Buffer.from(resultBase64, "base64"));
  } catch (error) {
    throw new Error(error instanceof Error && error.message ? error.message : "Native PBKDF2 failed");
  }
}
