export type PendingExternalVideo = {
  uri: string;
  filename: string;
  token: number;
};

export function isExternalVideo(video: { id: string }): boolean {
  return video.id.startsWith("external:");
}

type ExternalVideoListener = () => void;

let nextToken = 0;
let pendingExternalVideo: PendingExternalVideo | null = null;
const listeners = new Set<ExternalVideoListener>();

function filenameFromUri(uri: string): string {
  const pathWithoutQuery = uri.split(/[?#]/, 1)[0];
  const lastSegment = pathWithoutQuery.split("/").pop() ?? "";
  if (!lastSegment) return "Video";
  try {
    const decoded = decodeURIComponent(lastSegment);
    return decoded || "Video";
  } catch {
    return lastSegment || "Video";
  }
}

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

export function setPendingExternalVideo(uri: string): void {
  nextToken += 1;
  pendingExternalVideo = {
    uri,
    filename: filenameFromUri(uri),
    token: nextToken,
  };
  notifyListeners();
}

export function getPendingExternalVideo(): PendingExternalVideo | null {
  return pendingExternalVideo;
}

export function subscribeToPendingExternalVideo(listener: ExternalVideoListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearPendingExternalVideo(token: number): void {
  if (pendingExternalVideo?.token !== token) return;
  pendingExternalVideo = null;
  notifyListeners();
}
