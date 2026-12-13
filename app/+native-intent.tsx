import { setPendingExternalVideo } from "@/lib/external-video";

type NativeIntent = {
  path: string;
  initial: boolean;
};

export function redirectSystemPath({ path, initial }: NativeIntent): string {
  try {
    void initial;
    const lowerPath = path.toLowerCase();
    if (lowerPath.startsWith("content://") || lowerPath.startsWith("file://")) {
      setPendingExternalVideo(path);
      return "/";
    }
    return path;
  } catch {
    return path;
  }
}
