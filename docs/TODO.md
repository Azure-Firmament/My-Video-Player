# My Video Player — TODO

**Source snapshot:** `f4a9aeb471ac1080eafbe9de3a3ae98a4620cab6` (`main`). Status reflects the committed source plus user-reported phone tests; it does not imply a build or phone test of the newest player changes.

Status key: **Done** = implemented in source and sufficiently confirmed; **Partial** = implemented in part or still needs device confirmation; **Not started** = remains to be implemented.

## Implemented / substantially complete

- **Done — Branding and dark visual system:** app name “My Video Player”; blue play-triangle app/icon assets; black theme with `#4a86e8` blue, `#f0455a` red badges, `#3a3a3c` chips and `#3d4550` folder color. Name, slug, scheme and Android package are retained in the handover ZIP.
- **Done — Offline library persistence:** library/settings/history stored locally; played time, resume progress, mark-as state and last-played data are persisted.
- **Done — Storage scanning foundations:** direct real-path scan when Android All files access is granted, MediaLibrary/MediaStore fallback, saved SAF folder fallback, configurable extension filtering, optional hidden entries, scan progress and diagnostic capture. Direct scanning was reported working on the user’s phone in an earlier build.
- **Done — Merge and folder identity:** scans merge by normalized real path; saved-folder URI paths are reconciled with indexed paths; videos are de-duplicated; folder keys use canonical normalized paths.
- **Done — Library cache and lazy metadata:** cached library/grants and scan profile; visible-row metadata/thumbnail work is lazy and bounded, cached by file identity including path/size/modified time.
- **Done — Main browsing modes:** All folders, Files and hierarchical Folders mode; List/Grid; folder drill-in and parent navigation; empty-folder diagnostics; user reported the tree and sorting working in 1.0.11, and the opened-root spacing fix in 1.0.12.
- **Done — View/settings surface:** sort options, field toggles, hidden and `.nomedia` options, custom extensions, scan and folder diagnostics, and persistent preferences are present.
- **Done — Basic player and playlists:** full-screen playback, seek/play controls, current-folder playlist context, loop modes, A–B panel, speed and zoom surfaces, and player status/error handling are present.

## Partial / requires completion or phone verification

- **Partial — Player A–B:** controls/window exist; persist exact A/B timestamps and show points as `m:ss`.
- **Partial — Rotation and playlist behavior:** rotation control exists but must reliably toggle both ways; shuffle must be limited to the current folder; orient the next video before displaying it.
- **Partial — Player tap/double-tap and layout:** the tap handling checkpoint (`12faa94`) and player layout checkpoint (`864dc0f`) are present in this source history but have **never been installed or tested on the phone**. Verify single side tap toggling, center play/pause, double-tap seek without a visibility flash, control/panel touch separation, immersive status/navigation bars, title/buttons layout, and long titles on the device.
- **Partial — Screenshot/PiP:** buttons/surfaces exist, but screenshot behavior and the full custom PiP controls from the brief need implementation/validation.
- **Partial — File operations:** SAF-backed system picker path exists for Move/Copy; the requested in-app destination browser, Rename, and complete selection action bar are not finished.
- **Partial — Cache compatibility:** stale Android Auto Backup restores can overlay older local state; clearing app data currently works around it. Disable Auto Backup, version persisted data and discard incompatible old caches.
- **Partial — Cosmetics and lint:** landscape Sort grid should remain five columns; refine A–B styling/reference details; remove three unused-symbol lint warnings.

## Not started / still to build

- **Not started — Long-press quick speed interaction:** 2.0× default, 0.25/0.5/1/1.5/2/2.5/3/4 choices, sideways drag selection, collapse after 1.5 seconds, revert on release, and natural-pitch audio at all speeds. Fast playback currently sounds distorted.
- **Not started — Zoom interaction completion:** long-press zoom menu for Fit, Stretch, Crop, 100%, Custom; working two-finger pinch zoom with a transient percentage label.
- **Not started — Full in-app file-operation browser:** Move/Copy destination browsing plus Rename and complete selection actions as in the brief.

## Ordered remaining work

1. Player: exact A–B time storage and `m:ss` display; rotation both ways; shuffle limited to current folder; next-video orientation before display.
2. Long-press quick speed and natural-pitch playback.
3. Zoom menu and pinch zoom with percentage.
4. Screenshot and custom PiP buttons.
5. In-app Move/Copy destination browser, Rename, selection action bar.
6. Prevent stale Auto Backup restore (disable backup, version data, discard old caches).
7. Cosmetic: Sort grid stays five columns in landscape; A–B window and remaining reference details.
8. Remove three unused-symbol lint warnings.

## Verification note

This is a source-level handover only. It did not modify app behavior, run `pnpm check`, run `pnpm lint`, create an APK, or install/test a build. Do not treat a clean static check as proof of Android behavior; compare device observations with the Settings diagnostics, especially for SAF, path scanning, permissions, player gestures and orientation.
