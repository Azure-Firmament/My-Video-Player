const { withAndroidManifest } = require("@expo/config-plugins");

module.exports = function withAllFilesAccess(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const usesPermissions = manifest["uses-permission"] ?? [];
    const permission = "android.permission.MANAGE_EXTERNAL_STORAGE";
    if (!usesPermissions.some((item) => item.$?.["android:name"] === permission)) {
      usesPermissions.push({ $: { "android:name": permission } });
    }
    manifest["uses-permission"] = usesPermissions;
    return mod;
  });
};
