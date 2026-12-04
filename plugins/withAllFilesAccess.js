const { withAndroidManifest, withMainActivity } = require("@expo/config-plugins");

module.exports = function withAllFilesAccess(config) {
  const withManifest = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const usesPermissions = manifest["uses-permission"] ?? [];
    const permission = "android.permission.MANAGE_EXTERNAL_STORAGE";
    if (!usesPermissions.some((item) => item.$?.["android:name"] === permission)) {
      usesPermissions.push({ $: { "android:name": permission } });
    }
    manifest["uses-permission"] = usesPermissions;
    return mod;
  });

  return withMainActivity(withManifest, (mod) => {
    if (mod.modResults.language !== "kt") return mod;
    let contents = mod.modResults.contents;
    const importLine = "import expo.modules.allfilesaccess.LegacyPictureInPictureBridge";
    const callbackMarker = "LegacyPictureInPictureBridge.onUserLeaveHint(this)";
    if (!contents.includes(importLine)) {
      contents = contents.replace(/^(package [^\n]+)$/m, `$1\n${importLine}`);
    }
    if (!contents.includes(callbackMarker)) {
      const activityDeclaration = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
      if (!activityDeclaration.test(contents)) {
        throw new Error("Could not find the Kotlin MainActivity declaration for the legacy PiP hook.");
      }
      contents = contents.replace(
        activityDeclaration,
        `$&\n  override fun onUserLeaveHint() {\n    super.onUserLeaveHint()\n    ${callbackMarker}\n  }`
      );
    }
    mod.modResults.contents = contents;
    return mod;
  });
};
