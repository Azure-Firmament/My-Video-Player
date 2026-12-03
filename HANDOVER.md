# My Video Player — Handover

**Source snapshot:** Git commit `f4a9aeb471ac1080eafbe9de3a3ae98a4620cab6` on `main` (the project source included in the companion ZIP). This handover was prepared from that committed source and the user’s task history. The ZIP’s Expo config is deliberately account-neutral; the checked-out project’s config was not changed.

## Project goal and supplied design

My Video Player is an offline-first, Android-oriented video library and player built with Expo, React Native, TypeScript, and a small native Android module. The user’s design reference is `/docs/html-design-reference.html`; the exact original plain-text brief recovered from the task conversation is `/docs/original-brief.txt`. The app is named **My Video Player**. The intended visual system is true black `#000`, blue accent `#4a86e8`, red badges `#f0455a`, grey chips `#3a3a3c`, and folder color `#3d4550`, without a light theme. The app exposes **All folders**, **Files**, and hierarchical **Folders** modes, List/Grid layouts, sorting, configurable fields and advanced visibility options, selection actions, and a full-screen player with gesture controls.

The brief defines the default video extensions as `mp4, mkv, avi, mov, wmv, flv, webm, m4v, 3gp, 3g2, mpg, mpeg, ts, m2ts, mts, ogv, vob, divx, f4v, asf, rm, rmvb`; user-configurable extensions and hidden-file/`.nomedia` settings are also part of the design. Original reference details should be read from the two `/docs` files rather than inferred from this summary.

## Source map

- `app/(tabs)/index.tsx` is the principal library screen and contains the library rows/tiles, view and settings dialogs, extensions/settings surfaces, selection UI, scan coordination, folder browsing/navigation, diagnostics, and `PlayerModal` playback UI/gestures. It is the primary place to trace visible behavior.
- `lib/media.ts` implements Android MediaLibrary/MediaStore-backed enumeration and SAF tree scanning, extension handling, and media sorting helpers.
- `lib/all-files-scan.ts` implements direct filesystem enumeration for Android when All files access is granted. It uses configured extensions, honors hidden-item policy, skips `Android/data` and `Android/obb`, and applies traversal limits.
- `lib/media-cache.ts` persists the library snapshot, folders/videos, saved SAF grants and related scan profile/mtime information locally as JSON. This is device-local library state, not a server media upload.
- `lib/library-settings.ts` stores view/library preferences and per-video history such as played time, mark-as state, last-played associations, and resume progress using AsyncStorage.
- `lib/video-metadata-cache.ts` caches lazy metadata and thumbnail results, keyed by path, size, and modified time, with bounded work concurrency.
- `modules/all-files-access/` contains the Expo local module: TypeScript bridge, module metadata, Android Gradle file, and Kotlin implementation that checks/opens Android’s All files access settings page.
- `plugins/withAllFilesAccess.js` is the Expo config plugin that adds the Android permission/configuration needed by that module.
- `app.config.ts` is the Expo app configuration. In the ZIP only, `owner` and `extra.eas.projectId` are removed; name, slug, scheme, Android package, plugins, icons, and other app settings are retained.
- `eas.json` contains the `preview` profile configured for `distribution: internal` and Android `buildType: apk`.
- `package.json` and `pnpm-lock.yaml` define the Expo SDK 58 / React Native / TypeScript dependencies and reproducible pnpm install.
- `assets/images/` contains app icon, blue play-triangle branding, splash, adaptive foreground/background/monochrome assets, and web favicon. The ZIP includes these tracked assets.

## Scanning, storage, merge, cache, and refresh

On Android with **All files access** granted, direct scanning walks storage by real filesystem path and can find configured nonstandard extensions and hidden files when “Show hidden” is on. It avoids `Android/data` and `Android/obb`, which Android protects. When broad access is not granted, the app retains MediaLibrary/MediaStore results and rescans user-granted SAF folders as available. SAF grants are persisted and saved locally; if a saved grant stops working, the app can report the problem rather than silently treating it as a successful scan.

The source results are merged and de-duplicated using normalized real paths when available (with asset identity as a fallback where paths are unavailable). A granted tree URI is mapped to the corresponding storage path for matching; the primary volume maps under `/storage/emulated/0`, removable volume IDs under `/storage/<volume-id>`. Folder keys are canonicalized from normalized real paths and are intended to be used consistently for folder rows, folder selection, cache entries, and opened-folder lookups.

The library cache stores the library snapshot, discovered videos/folders and grants, plus scan profile information used by the rescan logic. Metadata and thumbnails are read lazily for visible rows through the native metadata path rather than blocking the main file enumeration; cached metadata is invalidated by path/size/modified-time changes and work is concurrency-limited. The user’s explicit rescan policy is: load cached results immediately on launch; scan on first use if no saved library exists, pull-to-refresh, the first grant of All files access, an extension change only when cache cannot answer, a Show hidden change only when the prior cache skipped hidden items, or an explicit **Rescan now** action in Settings. Changes to sort, view mode, layout, fields and other display preferences should filter/re-sort cached results rather than start a scan. A visible progress banner is used while a scan is running.

## Views, sorting, and navigation

- **All folders** is a flat list of folders that directly contain videos. Opening a folder shows its own videos; this mode does not turn into the hierarchical child-folder browser.
- **Files** shows the video library as a list or grid.
- **Folders** builds a real tree from canonical filesystem paths. Its top level is storage roots (Internal and discovered removable volume IDs); with only internal storage the user enters the internal root. Intermediate folders are included when they contain videos somewhere below. Folder rows use recursive counts/size/unplayed counts. Opening a folder shows its direct videos and child folders as applicable; back navigation goes to the parent canonical path and then to the storage list.
- Sorting supports Title, Date, Played time, Status, Length, Size, Resolution, Path, Frame rate and Type with ascending/descending order. Video metadata-dependent sorts use the lazily loaded values; items without the relevant value are placed after those with values. Folder sort values are derived from the folder’s contents where meaningful.
- Settings diagnostics include the active view mode/sort key/direction and sample sort values, folder scan attempt/stage/error and per-folder traversal counters, and last tapped folder key, video count, empty reason, and rendered row types/count. Player tap diagnostics record the last zone/count/read visibility/handler. These diagnostics are especially useful when comparing an APK’s behavior with static checks.

Android’s document picker may refuse broad storage roots even when a user chooses a drive; this is why direct scanning uses the Android All files access special permission and SAF remains a fallback for individually granted locations. **USB is not automatically detected or mounted by the app**; if the volume is mounted and visible to Android and the permission allows it, path scanning may include it, otherwise use Add folder/SAF when the provider offers access. Android 11+ restricts `Android/data` and `Android/obb`; the direct scanner intentionally skips them.

## Player architecture and current behavior

`PlayerModal` in `app/(tabs)/index.tsx` owns the full-screen video player, playlist context, action controls, panels, and interactions. The main gesture layer uses React Native Gesture Handler (RNGH) with touch position separating left/middle/right zones: side taps toggle control visibility, middle taps toggle playback, and side double-taps seek ten seconds while restoring the controls’ pre-first-tap state. Controls are kept separate from actionable controls and panel overlays to avoid touch-through. Player quick actions include A–B repeat, speed, screenshot, rotation, shuffle, and loop; separate overlays are used for A–B, speed, and zoom. The player uses the current folder/playlist context for previous/next and loop/shuffle behavior, with playback marks committed after the playback-start event rather than merely on row selection.

The supplied reference is the final authority for target behavior, but several player details remain incomplete (see ordered work below). In particular, the user explicitly reports that the latest tap/double-tap implementation checkpoint `12faa94` and player-layout checkpoint `864dc0f` have **never been installed or tested on the phone**. Do not describe those two changes as phone-verified. Earlier user testing confirmed direct storage scanning and folder navigation in prior installed builds, including a successful 1.0.4 folder scan and a successful direct scan in 1.0.6; later folder tree/sorting were reported working in 1.0.11 and the layout gap fix passed in 1.0.12. The latest two player changes remain pending device validation. This package operation did not run a build, install, or device test.

## Known issues and verification traps

- Android Auto Backup can restore an older local library/settings snapshot after reinstall, making current data appear stale. Clearing app data has resolved this for the user. Disabling Auto Backup, versioning the persisted data format, and discarding incompatible old caches remain work items.
- Checks such as TypeScript/lint do not reproduce every Android gesture, document-provider, orientation, immersive-mode, media-decoder, or permission behavior. Phone observations have sometimes differed from what source inspection or automated checks suggested; use Settings diagnostics to capture the actual path, stage, tap handler and rendered list when reproducing.
- The app is intended for personal use. `MANAGE_EXTERNAL_STORAGE` / All files access is a restricted Android permission, and this implementation is **not intended for Google Play distribution**. Do not promise Play Store eligibility.
- Do not claim the newest tap handling, double-tap seeking, or player layout is phone-verified. No build was produced for this handover.

## Build from this source

### EAS preview APK

Requirements: Node.js compatible with Expo SDK 58, pnpm (the repo pins `pnpm@9.12.0`), an Expo account with access to the intended personal account or organization, and network access to EAS. In the project root:

```sh
pnpm install --frozen-lockfile
npx eas-cli@latest login
npx eas-cli@latest build:configure
npx eas-cli@latest project:init
npx eas-cli@latest build --platform android --profile preview
```

Because this handover ZIP omits the former account’s `owner` and EAS project ID, authenticate as the new account/organization and initialize or link a new EAS project under that account before the first EAS build. Follow the CLI’s organization/project selection prompts; EAS creates a new project if you choose to initialize one. The resulting new project ID may be added to `extra.eas.projectId` later if the owner wishes to pin the association; do not restore the old ID. `eas.json` already makes the preview output an internal-distribution Android APK. The account owner must also ensure the account/org has EAS Build access and resolve any permission prompts.

If EAS reports “project belongs to a different user,” verify which account `eas whoami` reports, log out and back in to the intended account, ensure the organization member has permission, and make sure the checked-out app config does not contain the prior owner/project ID. Then initialize/link a fresh EAS project under the correct owner and use its new ID. Do not repeatedly retry builds against the old project ID.

### Local Android APK

Requirements: Linux/macOS build host, Node.js, pnpm, Android SDK with platform/build tools and accepted licenses, and a JDK compatible with the Android Gradle Plugin shipped by the resolved Expo SDK (JDK 17 is the expected baseline; use the SDK/Gradle diagnostics if a newer toolchain is required). In the project root:

```sh
pnpm install --frozen-lockfile
npx expo prebuild --platform android
cd android
./gradlew assembleRelease
```

The generated release APK is normally at `android/app/build/outputs/apk/release/app-release.apk`. A development install can instead use `npx expo run:android` after Android SDK/device setup. Do not commit generated `android/` build output unless the project owner specifically wants generated native projects tracked. The EAS local runner is another option on supported Linux/macOS systems:

```sh
npx eas-cli@latest build --local --platform android --profile preview
```

A local Android build still requires the Android SDK, Java toolchain and native build dependencies. The source ZIP intentionally excludes `node_modules`, caches and build outputs; install dependencies from the lockfile first.

## Remaining work — priority order

1. **Player functional fixes:** store A–B points at exact playback times while displaying them as `m:ss`; make rotation toggle in both directions; constrain shuffle to the current folder; apply the next video’s orientation before showing it.
2. **Long-press quick speed:** default to 2.0×, support 0.25/0.5/1/1.5/2/2.5/3/4 steps and sideways drag, collapse after 1.5 seconds, and revert to selected speed on release. Preserve natural pitch at all speeds; fast playback currently sounds distorted.
3. **Zoom:** long-press zoom opens Fit/Stretch/Crop/100%/Custom (currently it changes zoom); implement working two-finger pinch zoom with a percentage label (currently it does not work).
4. **Screenshot button and PiP custom buttons** from the reference.
5. **In-app file operations:** Move/Copy destination browser, Rename, and the selection action bar.
6. **Auto Backup/data compatibility:** disable Auto Backup, add a data-format version, and discard older caches to prevent stale restored data.
7. **Cosmetic:** keep the View-menu Sort grid at five columns in landscape; refine the A–B window and finish remaining reference styling.
8. **Lint cleanup:** remove the three unused-symbol lint warnings.

## Source and package scope

The downloadable ZIP is a `git archive` of the exact source commit identified at the top, with the two original design inputs and this handover/TODO documentation added under `/docs` and the root. Only the staged copy of `app.config.ts` is account-neutralized. Dependencies (`node_modules`), generated build directories, and caches are excluded. No app behavior was changed and no build was run for this handover.
