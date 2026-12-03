# My Video Player — proposed implementation plan

## Product and architecture

Continue from the uploaded Expo Router / React Native / TypeScript project rather than replacing it. Preserve and extend its existing Android media discovery in `lib/media.ts` (MediaLibrary-indexed scan plus the user-selected Storage Access Framework scan) and its local settings/history persistence in `lib/library-settings.ts`. Keep video files, scan results, preferences, progress and marks on-device; do not upload or stream user media or put its index in the server/database. Keep the existing app slug, scheme and generated Android package identifier stable so this remains the same install identity. Change the visible app name to **My Video Player** and use the user's supplied blue play-triangle logo for the native branding assets.

The library will use the three requested modes—All folders, Files and Folders—with List/Grid layouts, the HTML's dark visual hierarchy, full folder navigation, metadata, play-state labels, selection mode, and view/settings dialogs. Saved state will extend the existing local record to include per-video mark, last-played timestamp, resume position and folder-level last-played video. Settings defaults will match the brief, including the exact standard extension list, view mode/layout/sort and checked metadata fields. Settings import/export remains a local JSON file flow.

The existing basic Expo Video player will be refactored into a full-screen native player surface using the existing Expo video stack where possible. It will add custom control overlays, progress/resume persistence, previous/next and loop behavior, A–B repeat, playback speed, orientation handling, lock, gestures and PiP. Selection actions will reuse the library's file references and add the requested mark/rename/delete operations and a storage/folder destination picker for copy/move. Android-specific operations will be isolated from the shared React Native UI rather than mixed into the library screen.

## Design

- **Design Movement:** faithful translation of the supplied dark Android video-player reference, with compact media-library rows and restrained system-style overlays.
- **Core Principles:** true-dark viewing surfaces; recognizable local file hierarchy; dense but legible metadata; controls that disappear when the video should be the focus.
- **Color Philosophy:** black (#000) keeps attention on video; electric blue (#4a86e8) marks selection, actions and last-played items; red (#f0455a) is reserved for new/unplayed badges; gray (#3a3a3c) keeps metadata quiet; folder glyphs use #3d4550.
- **Layout Paradigm:** compact title/action header, direct folder/video list or two-column tiles, and a separate full-screen player with controls grouped at the top and bottom.
- **Signature Elements:** blue play-triangle brand mark; red NEW/unplayed badge; blue duration/progress accent over 16:9 thumbnails.
- **Interaction Philosophy:** direct tap opens a folder or plays a video; long-press starts selection; menus and destructive actions remain explicit; player gestures are scoped to predictable screen regions.
- **Animation:** short fades and small top/bottom control slides; controls stay hidden on automatic transitions and looping; no decorative continuous motion.
- **Typography System:** Android system sans-serif, bold white screen titles, medium video titles, and compact muted metadata/chips.
- **Brand Essence:** a focused offline library for people who want to find and resume local videos quickly; practical, quiet, dependable.
- **Brand Voice:** brief, action-led and privacy-conscious. Example lines: “Scan this device” and “Your videos stay on this device.”
- **Wordmark & Logo:** use the user-provided rounded blue play triangle on a black square as the native icon; do not invent an unrelated mark.
- **Signature Brand Color:** #4a86e8.

## Project structure

- `app/(tabs)/index.tsx`: retain the existing library entry point and connect it to extracted library components and state.
- `app/` and `components/library/`: folder/file rows and tiles, section labels, bottom path bar, view panel, settings panel, selection action bar, dialogs and destination picker.
- `components/player/`: full-screen player, control groups, seek bar, speed panel, A–B repeat window, gesture/indicator overlays, and PiP controls.
- `lib/media.ts`: preserve existing MediaLibrary and SAF scanning code; add persisted storage grants, folder hierarchy, real file metadata/thumbnails where the platform exposes them, and safe Android file operations.
- `lib/library-settings.ts`: preserve local settings storage and extend it for mark state, resume progress, last-played state, and serialized settings.
- `assets/images/` and `app.config.ts`: apply the supplied logo to launcher/splash/adaptive icon assets and set the visible name while retaining stable app identifiers and existing necessary configuration.

## Material platform constraints

Android scoped storage does not let an ordinary app silently enumerate every SD-card or USB/OTG volume. The current scanner can discover Android-indexed videos and recursively scan a folder the user explicitly grants through SAF; it cannot promise automatic access to arbitrary storage roots. The implementation will keep that permission-based path, retain granted folder roots where supported, and present the available storage roots/folders clearly. Android may refuse a volume root, and SAF provider permissions can limit cross-provider move/copy/rename/delete operations.

The existing MediaLibrary asset model provides some real metadata but does not guarantee file path, file size or frame rate for every indexed video. SAF can provide size/path for accessible document-provider files; accurate frame rate and screenshot capture from the active native video surface may require additional native modules and a custom Android build. The custom controls, orientation, gestures, PiP and storage actions must be validated on a native Android build/device; Web Preview is only for shared UI and deterministic logic, and Expo Go is not a substitute for those device-only checks. Any native capability that is not supportable with the supplied SDK/dependencies will be reported rather than represented as working.
