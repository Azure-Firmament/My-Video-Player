# DarkPlay Offline Video Player

DarkPlay is an Android-first, offline-capable local video library built with Expo SDK 58, Expo Router, React Native and TypeScript. It does not upload or stream the user's videos. Library preferences and playback history are stored locally on the device.

## Android use

Tap **Scan this device** to request video-library permission and list videos indexed by Android. Tap **Choose a storage folder** (or **Add folder**) to grant access with Android's Storage Access Framework. The folder scanner can discover custom extensions and, when enabled in View → Advanced, dot-hidden videos and videos in `.nomedia` folders. It can also scan accessible folders on removable storage. Re-select the folder to scan it again.

Android limits what a normal application can enumerate. MediaLibrary cannot return every physical path, exact size, or frame rate for all indexed videos. Android may prevent selection of an entire storage-volume root, and Web Preview cannot scan device storage. When needed, select an accessible media subfolder. Missing metadata is shown as “—”. The extension list filters discovered files; adding a suffix does not guarantee that a codec can be played by Android's media engine.

Use the View menu for All folders / Files / Folders, List / Grid, sorting, metadata fields, and advanced display options. Settings lets you add or remove extensions and import/export settings as JSON. Video playback uses the platform video player controls with 10-second skip buttons.

## Development

This is the initialized Manus-managed Expo project. The project uses `pnpm dev:metro` for the Expo Web/Metro process on port 8081, `pnpm dev:server` for the starter API on port 3000, and `pnpm db:push` for the starter schema. A native Android build is needed to validate actual storage permissions, SAF scanning, and offline file playback; Web Preview is only the interface preview.
