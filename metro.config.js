const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const path = require("path");

const config = getDefaultConfig(__dirname);

config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules ?? {}),
  assert: require.resolve("assert/"),
  buffer: require.resolve("buffer/"),
  crypto: require.resolve("crypto-browserify"),
  constants: require.resolve("constants-browserify"),
  events: require.resolve("events/"),
  fs: require.resolve("memfs"),
  http: require.resolve("stream-http"),
  https: require.resolve("https-browserify"),
  os: require.resolve("os-browserify/browser"),
  path: require.resolve("path-browserify"),
  process: require.resolve("process/browser"),
  stream: require.resolve("readable-stream"),
  util: require.resolve("util/"),
  url: require.resolve("url/"),
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolvedModuleName = moduleName.startsWith("node:") ? moduleName.slice(5) : moduleName;
  const originModulePath = context.originModulePath?.replace(/\\/g, "/") ?? "";
  if (originModulePath.includes("/node_modules/@filen/sdk/") && resolvedModuleName === "@noble/hashes/pbkdf2") {
    return context.resolveRequest(context, path.join(__dirname, "lib/pbkdf2-shim.ts"), platform);
  }
  return context.resolveRequest(context, resolvedModuleName, platform);
};

module.exports = withNativeWind(config, {
  input: "./global.css",
});
