import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import type { LibrarySettings } from "./library-settings";

type FilenSDKConfig = import("@filen/sdk").FilenSDKConfig;
type FilenSDKInstance = import("@filen/sdk").FilenSDK;

export type FilenSDKRuntime = {
  FilenSDK: typeof import("@filen/sdk").FilenSDK;
  Buffer: typeof import("buffer").Buffer;
};

export type FilenBackupStatus = {
  lastSuccessAt: string | null;
  lastResult: "success" | "failed" | "auth-failed" | null;
  lastSuccessfulSnapshot: string | null;
};

export type FilenBackupStatusListener = (running: boolean, status?: FilenBackupStatus) => void;
export type FilenSettingsBackup = {
  savedAt: string;
  preferences: Record<string, unknown>;
};

export type FilenSignInTimingPhase = "SDK/polyfills" | "SDK instance" | "login" | "post-login";
export type FilenSignInTimingStatus = "in-progress" | "success" | "failed";

export type FilenKeyDerivationMode = "not-run" | "native" | "javascript-fallback";

export type FilenSignInTiming = {
  status: FilenSignInTimingStatus;
  phasesReached: FilenSignInTimingPhase[];
  activePhase: FilenSignInTimingPhase | null;
  sdkRuntimeMs: number | null;
  sdkInstanceMs: number | null;
  loginMs: number | null;
  loginRequestCount: number;
  loginNetworkMs: number;
  loginLocalEstimateMs: number | null;
  postLoginMs: number | null;
  totalMs: number | null;
  authVersion: 1 | 2 | 3 | null;
};

export type FilenSignInTimingSession = {
  startedAtMs: number;
  loginCompletedAtMs: number | null;
  timing: FilenSignInTiming;
};

function readFilenSignInTimingClockMs(): number {
  return Date.now();
}

let lastFilenSignInTiming: FilenSignInTiming | null = null;
const filenSignInTimingListeners = new Set<() => void>();
let filenKeyDerivationMode: FilenKeyDerivationMode = "not-run";
const filenKeyDerivationListeners = new Set<() => void>();
let unsubscribeFromPbkdf2Shim: (() => void) | null = null;

export function getLastFilenSignInTiming(): FilenSignInTiming | null {
  return lastFilenSignInTiming;
}

export function subscribeToFilenSignInTiming(listener: () => void): () => void {
  filenSignInTimingListeners.add(listener);
  return () => filenSignInTimingListeners.delete(listener);
}

export function getFilenKeyDerivationMode(): FilenKeyDerivationMode {
  return filenKeyDerivationMode;
}

export function subscribeToFilenKeyDerivationMode(listener: () => void): () => void {
  filenKeyDerivationListeners.add(listener);
  return () => filenKeyDerivationListeners.delete(listener);
}

function updateFilenKeyDerivationMode(mode: FilenKeyDerivationMode): void {
  if (filenKeyDerivationMode === mode) return;
  filenKeyDerivationMode = mode;
  filenKeyDerivationListeners.forEach((listener) => listener());
}

async function subscribeToPbkdf2ShimMode(): Promise<void> {
  try {
    const shim = await import("./pbkdf2-shim");
    const update = () => updateFilenKeyDerivationMode(shim.getPbkdf2ExecutionMode());
    if (!unsubscribeFromPbkdf2Shim) unsubscribeFromPbkdf2Shim = shim.subscribeToPbkdf2ExecutionMode(update);
    update();
  } catch {
    updateFilenKeyDerivationMode("javascript-fallback");
  }
}

function publishFilenSignInTiming(session: FilenSignInTimingSession): void {
  const now = readFilenSignInTimingClockMs();
  session.timing.totalMs = Math.max(0, now - session.startedAtMs);
  if (session.loginCompletedAtMs !== null) {
    session.timing.postLoginMs = Math.max(0, now - session.loginCompletedAtMs);
  }
  lastFilenSignInTiming = {
    ...session.timing,
    phasesReached: [...session.timing.phasesReached],
  };
  filenSignInTimingListeners.forEach((listener) => listener());
}

function startFilenSignInTimingPhase(session: FilenSignInTimingSession, phase: FilenSignInTimingPhase): void {
  if (!session.timing.phasesReached.includes(phase)) {
    session.timing.phasesReached = [...session.timing.phasesReached, phase];
  }
  session.timing.activePhase = phase;
  publishFilenSignInTiming(session);
}

function finishFilenSignInTimingPhase(session: FilenSignInTimingSession, phase: FilenSignInTimingPhase): void {
  if (session.timing.activePhase === phase) session.timing.activePhase = null;
  publishFilenSignInTiming(session);
}

export function createFilenSignInTimingSession(): FilenSignInTimingSession {
  const session: FilenSignInTimingSession = {
    startedAtMs: readFilenSignInTimingClockMs(),
    loginCompletedAtMs: null,
    timing: {
      status: "in-progress",
      phasesReached: [],
      activePhase: null,
      sdkRuntimeMs: null,
      sdkInstanceMs: null,
      loginMs: null,
      loginRequestCount: 0,
      loginNetworkMs: 0,
      loginLocalEstimateMs: null,
      postLoginMs: null,
      totalMs: null,
      authVersion: null,
    },
  };
  startFilenSignInTimingPhase(session, "SDK/polyfills");
  return session;
}

export function completeFilenSignInTimingSession(session: FilenSignInTimingSession): void {
  session.timing.status = "success";
  session.timing.activePhase = null;
  publishFilenSignInTiming(session);
}

export function failFilenSignInTimingSession(session: FilenSignInTimingSession): void {
  session.timing.status = "failed";
  session.timing.activePhase = null;
  publishFilenSignInTiming(session);
}

const FILEN_SESSION_PREFIX = "filen_account_v1";
const FILEN_SESSION_EMAIL_KEY = `${FILEN_SESSION_PREFIX}_email`;
const FILEN_SESSION_CHUNK_COUNT_KEY = `${FILEN_SESSION_PREFIX}_chunk_count`;
const FILEN_SESSION_CHUNK_SIZE = 1600;
const FILEN_SESSION_MAX_CHUNKS = 64;
const FILEN_BACKUP_STATUS_KEY = "darkplay.filen-backup-status.v1";
const FILEN_BACKUP_FOLDER_PATH = "/My Video Player Backup";

export const DEFAULT_FILEN_BACKUP_STATUS: FilenBackupStatus = {
  lastSuccessAt: null,
  lastResult: null,
  lastSuccessfulSnapshot: null,
};

let activeFilenAccountSdk: FilenSDKInstance | null = null;
let pendingFilenBackup: {
  settings: LibrarySettings;
  appVersion: string;
  generation: number;
  listener: FilenBackupStatusListener;
} | null = null;
let currentFilenBackupListener: { generation: number; listener: FilenBackupStatusListener } | null = null;
let filenBackupQueueRunning = false;
let filenBackupGeneration = 0;
let lastFilenBackupEpochMilliseconds = 0;

function filenSessionChunkKey(index: number): string {
  return `${FILEN_SESSION_PREFIX}_config_${index}`;
}

function createFilenBackupSavedAt(): string {
  return new Date().toISOString();
}

function createFilenBackupEpochMilliseconds(): number {
  const currentEpoch = Date.now();
  lastFilenBackupEpochMilliseconds = Math.max(currentEpoch, lastFilenBackupEpochMilliseconds + 1);
  return lastFilenBackupEpochMilliseconds;
}

function isFilenBackupStatus(value: unknown): value is FilenBackupStatus {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const status = value as Partial<FilenBackupStatus>;
  return (status.lastSuccessAt === null || (typeof status.lastSuccessAt === "string" && Number.isFinite(Date.parse(status.lastSuccessAt))))
    && (status.lastResult === null || status.lastResult === "success" || status.lastResult === "failed" || status.lastResult === "auth-failed")
    && (status.lastSuccessfulSnapshot === null || typeof status.lastSuccessfulSnapshot === "string");
}

function readErrorFields(error: unknown): { message: string; code: string; status: number | null } {
  if (!error || typeof error !== "object") return { message: typeof error === "string" ? error.toLowerCase() : "", code: "", status: null };
  const record = error as Record<string, unknown>;
  const response = record.response && typeof record.response === "object" ? record.response as Record<string, unknown> : null;
  const message = typeof record.message === "string" ? record.message.toLowerCase() : "";
  const code = typeof record.code === "string" ? record.code.toLowerCase() : "";
  const statusValue = response?.status ?? record.status;
  const status = typeof statusValue === "number" ? statusValue : null;
  return { message, code, status };
}

function isFilenSessionFailure(error: unknown): boolean {
  const { message, code, status } = readErrorFields(error);
  if (status === 401 || status === 403) return true;
  return /(unauthori[sz]ed|not authenticated|not logged in|login required|auth[_ -]?(?:required|invalid|expired)|invalid.?api.?key|invalid.?session|session.*(?:invalid|expired|incomplete|unavailable)|(?:invalid|expired).*(?:session|token)|token.*(?:invalid|expired)|auth.*expired|invalid sdk config|(?:http\s*(?:status\s*)?|status(?:\s*code)?)\s*[:=]?\s*40[13]\b)/i.test(`${code} ${message}`);
}

async function clearStoredFilenSessionKeys(): Promise<boolean> {
  const keys = [
    FILEN_SESSION_EMAIL_KEY,
    FILEN_SESSION_CHUNK_COUNT_KEY,
    ...Array.from({ length: FILEN_SESSION_MAX_CHUNKS }, (_, index) => filenSessionChunkKey(index)),
  ];
  const results = await Promise.allSettled(keys.map((key) => SecureStore.deleteItemAsync(key)));
  return results.every((result) => result.status === "fulfilled");
}

async function saveStoredFilenSession(email: string, config: FilenSDKConfig): Promise<void> {
  const serializedConfig = JSON.stringify(config);
  const chunks = Array.from(
    { length: Math.ceil(serializedConfig.length / FILEN_SESSION_CHUNK_SIZE) },
    (_, index) => serializedConfig.slice(index * FILEN_SESSION_CHUNK_SIZE, (index + 1) * FILEN_SESSION_CHUNK_SIZE),
  );
  if (chunks.length === 0 || chunks.length > FILEN_SESSION_MAX_CHUNKS) {
    throw new Error("The Filen session is too large to store securely.");
  }
  if (!(await clearStoredFilenSessionKeys())) {
    throw new Error("The previous Filen session could not be cleared securely.");
  }
  try {
    await Promise.all(chunks.map((chunk, index) => SecureStore.setItemAsync(filenSessionChunkKey(index), chunk)));
    await SecureStore.setItemAsync(FILEN_SESSION_CHUNK_COUNT_KEY, String(chunks.length));
    await SecureStore.setItemAsync(FILEN_SESSION_EMAIL_KEY, email);
  } catch {
    const cleared = await clearStoredFilenSessionKeys();
    throw new Error(cleared ? "The Filen session could not be saved securely." : "The incomplete Filen session could not be cleared securely.");
  }
}

async function readStoredFilenSession(): Promise<{ email: string; config: FilenSDKConfig } | null> {
  const [email, storedChunkCount] = await Promise.all([
    SecureStore.getItemAsync(FILEN_SESSION_EMAIL_KEY),
    SecureStore.getItemAsync(FILEN_SESSION_CHUNK_COUNT_KEY),
  ]);
  if (!email || !storedChunkCount) return null;
  const chunkCount = Number(storedChunkCount);
  if (!Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > FILEN_SESSION_MAX_CHUNKS) {
    throw new Error("The saved Filen session is incomplete.");
  }
  const chunks = await Promise.all(
    Array.from({ length: chunkCount }, (_, index) => SecureStore.getItemAsync(filenSessionChunkKey(index))),
  );
  if (chunks.some((chunk) => chunk === null)) throw new Error("The saved Filen session is incomplete.");
  const parsedConfig: unknown = JSON.parse(chunks.join(""));
  if (!parsedConfig || typeof parsedConfig !== "object" || Array.isArray(parsedConfig)) {
    throw new Error("The saved Filen session is invalid.");
  }
  return {
    email,
    config: { ...(parsedConfig as FilenSDKConfig), email, connectToSocket: false },
  };
}

export async function getStoredFilenAccountEmail(): Promise<string | null> {
  return SecureStore.getItemAsync(FILEN_SESSION_EMAIL_KEY);
}

export async function loadFilenSDKRuntime(): Promise<FilenSDKRuntime> {
  const [bufferModule, processModule] = await Promise.all([import("buffer"), import("process")]);
  const processDefault = (processModule as unknown as { default?: unknown }).default;
  Object.assign(globalThis, {
    global: globalThis,
    Buffer: bufferModule.Buffer,
    process: processDefault ?? processModule,
    IS_EXPO_REACT_NATIVE: true,
    IS_REACT_NATIVE: true,
  });

  const expoCryptoModule = await import("expo-crypto");
  const existingCrypto = globalThis.crypto as Crypto | undefined;
  if (!existingCrypto || typeof existingCrypto.getRandomValues !== "function") {
    const cryptoWithRandomValues = existingCrypto ?? ({} as Crypto);
    Object.defineProperty(cryptoWithRandomValues, "getRandomValues", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: expoCryptoModule.getRandomValues,
    });
    if (!existingCrypto) {
      Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        enumerable: false,
        writable: true,
        value: cryptoWithRandomValues,
      });
    }
  }

  const cryptoModule = await import("crypto");
  const cryptoShim = ((cryptoModule as unknown as { default?: unknown }).default ?? cryptoModule) as Record<string, unknown>;
  if (typeof cryptoShim.randomUUID !== "function") {
    Object.defineProperty(cryptoShim, "randomUUID", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: expoCryptoModule.randomUUID,
    });
  }

  await subscribeToPbkdf2ShimMode();
  const { FilenSDK } = await import("@filen/sdk");
  return { FilenSDK, Buffer: bufferModule.Buffer };
}

export async function signInToFilenAccount(
  email: string,
  password: string,
  twoFactorCode: string,
  timingSession: FilenSignInTimingSession = createFilenSignInTimingSession(),
): Promise<void> {
  let sdk: FilenSDKInstance | null = null;
  try {
    let phaseStartedAtMs = readFilenSignInTimingClockMs();
    const runtime = await loadFilenSDKRuntime();
    timingSession.timing.sdkRuntimeMs = readFilenSignInTimingClockMs() - phaseStartedAtMs;
    finishFilenSignInTimingPhase(timingSession, "SDK/polyfills");

    phaseStartedAtMs = readFilenSignInTimingClockMs();
    startFilenSignInTimingPhase(timingSession, "SDK instance");
    sdk = new runtime.FilenSDK({ metadataCache: true, connectToSocket: false });
    timingSession.timing.sdkInstanceMs = readFilenSignInTimingClockMs() - phaseStartedAtMs;
    finishFilenSignInTimingPhase(timingSession, "SDK instance");

    const originalFetch = globalThis.fetch;
    let loginRequestCount = 0;
    let loginNetworkMs = 0;
    const measuredFetch: typeof fetch = async (...args) => {
      loginRequestCount += 1;
      const requestStartedAtMs = readFilenSignInTimingClockMs();
      try {
        const response = await Reflect.apply(originalFetch, globalThis, args) as Response;
        return response;
      } finally {
        loginNetworkMs += readFilenSignInTimingClockMs() - requestStartedAtMs;
      }
    };
    startFilenSignInTimingPhase(timingSession, "login");
    const loginStartedAtMs = readFilenSignInTimingClockMs();
    let loginCompleted = false;
    try {
      if (typeof originalFetch === "function") globalThis.fetch = measuredFetch;
      await sdk.login({ email, password, twoFactorCode: twoFactorCode || undefined });
      timingSession.loginCompletedAtMs = readFilenSignInTimingClockMs();
      loginCompleted = true;
    } finally {
      try {
        if (typeof originalFetch === "function") globalThis.fetch = originalFetch;
      } finally {
        const loginMs = readFilenSignInTimingClockMs() - loginStartedAtMs;
        timingSession.timing.loginMs = loginMs;
        timingSession.timing.loginRequestCount = loginRequestCount;
        timingSession.timing.loginNetworkMs = loginNetworkMs;
        timingSession.timing.loginLocalEstimateMs = loginMs - loginNetworkMs;
        const authVersion = sdk.config.authVersion;
        if (authVersion === 1 || authVersion === 2 || authVersion === 3) {
          timingSession.timing.authVersion = authVersion;
        }
        if (loginCompleted) finishFilenSignInTimingPhase(timingSession, "login");
        else publishFilenSignInTiming(timingSession);
      }
    }

    startFilenSignInTimingPhase(timingSession, "post-login");
    const sessionConfig = { ...sdk.config };
    delete sessionConfig.email;
    delete sessionConfig.password;
    delete sessionConfig.twoFactorCode;
    sessionConfig.connectToSocket = false;
    await saveStoredFilenSession(email, sessionConfig);
    activeFilenAccountSdk = sdk;
    publishFilenSignInTiming(timingSession);
  } catch (error) {
    try {
      if (sdk) {
        sdk.logout();
        sdk.hmacKey = null;
      }
    } finally {
      failFilenSignInTimingSession(timingSession);
    }
    throw error;
  }
}
export async function signOutFromFilenAccount(): Promise<void> {
  let sdkReset = true;
  const sdk = activeFilenAccountSdk;
  activeFilenAccountSdk = null;
  if (sdk) {
    try {
      sdk.logout();
    } catch {
      sdkReset = false;
    }
    sdk.hmacKey = null;
  }
  const storageCleared = await clearStoredFilenSessionKeys();
  if (!sdkReset || !storageCleared) throw new Error("The Filen session could not be fully cleared.");
}

export async function loadFilenSDKFromStoredConfig(): Promise<FilenSDKInstance | null> {
  if (activeFilenAccountSdk) return activeFilenAccountSdk;
  const storedSession = await readStoredFilenSession();
  if (!storedSession) return null;
  const { FilenSDK } = await loadFilenSDKRuntime();
  activeFilenAccountSdk = new FilenSDK({ ...storedSession.config, email: storedSession.email, connectToSocket: false });
  return activeFilenAccountSdk;
}

export async function readFilenBackupStatus(): Promise<FilenBackupStatus> {
  try {
    const storedStatus = await AsyncStorage.getItem(FILEN_BACKUP_STATUS_KEY);
    if (!storedStatus) return { ...DEFAULT_FILEN_BACKUP_STATUS };
    const parsed: unknown = JSON.parse(storedStatus);
    return isFilenBackupStatus(parsed) ? parsed : { ...DEFAULT_FILEN_BACKUP_STATUS };
  } catch {
    return { ...DEFAULT_FILEN_BACKUP_STATUS };
  }
}

export async function clearFilenBackupStatus(): Promise<void> {
  await AsyncStorage.removeItem(FILEN_BACKUP_STATUS_KEY);
}

function isFilenMissingItemError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  const response = record.response && typeof record.response === "object" ? record.response as Record<string, unknown> : null;
  const code = typeof record.code === "string" ? record.code.toLowerCase() : "";
  const name = typeof record.name === "string" ? record.name.toLowerCase() : "";
  const status = response?.status ?? record.status;
  return code === "enoent" || code === "not_found" || name === "filenotfounderror" || status === 404 || status === "404";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function findFilenSettingsBackup(): Promise<FilenSettingsBackup | null> {
  const sdk = await loadFilenSDKFromStoredConfig();
  if (!sdk) throw new Error("The Filen account is unavailable.");

  let names: string[];
  try {
    names = await sdk.fs().readdir({ path: FILEN_BACKUP_FOLDER_PATH });
  } catch (error) {
    if (isFilenMissingItemError(error)) return null;
    throw new Error("The settings backup could not be checked.");
  }

  const candidates: Array<{ name: string; number: string }> = [];
  for (const name of names) {
    const match = /^settings-backup-(\d+)\.json$/.exec(name);
    if (!match) continue;
    candidates.push({ name, number: match[1].replace(/^0+(?=\d)/, "") });
  }
  candidates.sort((left, right) => right.number.length - left.number.length
    || (left.number === right.number ? 0 : left.number > right.number ? -1 : 1));

  let content: string | null = null;
  for (const candidate of candidates) {
    const path = `${FILEN_BACKUP_FOLDER_PATH}/${candidate.name}`;
    let item: Awaited<ReturnType<ReturnType<FilenSDKInstance["fs"]>["stat"]>>;
    try {
      item = await sdk.fs().stat({ path });
    } catch (error) {
      if (isFilenMissingItemError(error)) continue;
      throw new Error("The settings backup could not be checked.");
    }
    if (item.type !== "file") continue;
    try {
      content = (await sdk.fs().readFile({ path })).toString("utf8");
      break;
    } catch (error) {
      if (isFilenMissingItemError(error)) continue;
      throw new Error("The settings backup could not be read.");
    }
  }
  if (content === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("The settings backup is invalid.");
  }
  if (!isRecord(parsed) || parsed.format !== 1 || typeof parsed.savedAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T/.test(parsed.savedAt) || !Number.isFinite(Date.parse(parsed.savedAt))
    || !isRecord(parsed.preferences)) {
    throw new Error("The settings backup is invalid.");
  }
  return { savedAt: parsed.savedAt, preferences: parsed.preferences };
}

export async function recordFilenBackupRestoreStatus(settings: LibrarySettings, savedAt: string): Promise<FilenBackupStatus | null> {
  const status: FilenBackupStatus = {
    lastSuccessAt: savedAt,
    lastResult: "success",
    lastSuccessfulSnapshot: JSON.stringify(settings),
  };
  try {
    await AsyncStorage.setItem(FILEN_BACKUP_STATUS_KEY, JSON.stringify(status));
    return status;
  } catch {
    return null;
  }
}

export function cancelFilenSettingsBackupQueue(): void {
  filenBackupGeneration += 1;
  pendingFilenBackup = null;
  const currentListener = currentFilenBackupListener;
  currentFilenBackupListener = null;
  currentListener?.listener(false);
}

export function queueFilenSettingsBackup(
  settings: LibrarySettings,
  appVersion: string,
  listener: FilenBackupStatusListener,
): void {
  const request = { settings, appVersion, generation: filenBackupGeneration, listener };
  pendingFilenBackup = request;
  currentFilenBackupListener = { generation: request.generation, listener };
  listener(true);
  if (!filenBackupQueueRunning) {
    filenBackupQueueRunning = true;
    void drainFilenBackupQueue();
  }
}

async function storeFilenBackupStatus(status: FilenBackupStatus, generation: number): Promise<boolean> {
  if (generation !== filenBackupGeneration) return false;
  try {
    await AsyncStorage.setItem(FILEN_BACKUP_STATUS_KEY, JSON.stringify(status));
    return generation === filenBackupGeneration;
  } catch {
    return false;
  }
}

async function runOneFilenSettingsBackup(
  settings: LibrarySettings,
  appVersion: string,
  generation: number,
): Promise<FilenBackupStatus | null> {
  const previousStatus = await readFilenBackupStatus();
  const snapshot = JSON.stringify(settings);
  if (snapshot === previousStatus.lastSuccessfulSnapshot && previousStatus.lastSuccessAt) {
    const unchangedStatus: FilenBackupStatus = { ...previousStatus, lastResult: "success" };
    await storeFilenBackupStatus(unchangedStatus, generation);
    return unchangedStatus;
  }

  try {
    if (!appVersion) throw new Error("The app version is unavailable.");
    const sdk = await loadFilenSDKFromStoredConfig();
    if (!sdk) throw Object.assign(new Error("The saved Filen session is unavailable."), { code: "invalid_session" });
    if (generation !== filenBackupGeneration) return null;

    const folderUUID = await sdk.fs().mkdir({ path: FILEN_BACKUP_FOLDER_PATH });
    if (!folderUUID) throw new Error("The backup folder is unavailable.");
    const filename = `settings-backup-${createFilenBackupEpochMilliseconds()}.json`;
    const filePath = `${FILEN_BACKUP_FOLDER_PATH}/${filename}`;
    const savedAt = createFilenBackupSavedAt();
    const backupJson = JSON.stringify({ format: 1, appVersion, savedAt, preferences: settings });
    const [{ Buffer }, { Readable }] = await Promise.all([import("buffer"), import("stream")]);
    if (generation !== filenBackupGeneration) return null;

    await sdk.cloud().uploadLocalFileStream({
      source: Readable.from([Buffer.from(backupJson, "utf8")]),
      parent: folderUUID,
      name: filename,
    });
    if (generation !== filenBackupGeneration) return null;

    const uploadedNames = await sdk.fs().readdir({ path: FILEN_BACKUP_FOLDER_PATH });
    if (!uploadedNames.includes(filename)) throw new Error("The uploaded backup could not be verified.");
    const readBack = await sdk.fs().readFile({ path: filePath });
    if (readBack.toString("utf8") !== backupJson) throw new Error("The uploaded backup could not be verified.");
    if (generation !== filenBackupGeneration) return null;

    const oldBackups = uploadedNames.filter((name) => name !== filename
      && !name.includes("/")
      && !name.includes("\\")
      && name.startsWith("settings-backup-")
      && name.endsWith(".json"));
    for (const oldBackupName of oldBackups) {
      if (generation !== filenBackupGeneration) return null;
      await sdk.fs().unlink({ path: `${FILEN_BACKUP_FOLDER_PATH}/${oldBackupName}`, permanent: true });
    }

    const successStatus: FilenBackupStatus = {
      lastSuccessAt: savedAt,
      lastResult: "success",
      lastSuccessfulSnapshot: snapshot,
    };
    if (!(await storeFilenBackupStatus(successStatus, generation))) {
      return { ...previousStatus, lastResult: "failed" };
    }
    return successStatus;
  } catch (error) {
    if (generation !== filenBackupGeneration) return null;
    const failureStatus: FilenBackupStatus = {
      ...previousStatus,
      lastResult: isFilenSessionFailure(error) ? "auth-failed" : "failed",
    };
    await storeFilenBackupStatus(failureStatus, generation);
    return failureStatus;
  }
}

async function drainFilenBackupQueue(): Promise<void> {
  let lastStatus: FilenBackupStatus | undefined;
  try {
    while (pendingFilenBackup) {
      const request = pendingFilenBackup;
      pendingFilenBackup = null;
      currentFilenBackupListener = { generation: request.generation, listener: request.listener };
      if (request.generation !== filenBackupGeneration) continue;
      lastStatus = await runOneFilenSettingsBackup(request.settings, request.appVersion, request.generation) ?? lastStatus;
    }
  } catch {
    // All expected upload and status failures are converted to generic status results above.
  } finally {
    filenBackupQueueRunning = false;
    const currentListener = currentFilenBackupListener;
    currentFilenBackupListener = null;
    if (currentListener && currentListener.generation === filenBackupGeneration) {
      currentListener.listener(false, lastStatus ?? await readFilenBackupStatus());
    }
    if (pendingFilenBackup) {
      filenBackupQueueRunning = true;
      void drainFilenBackupQueue();
    }
  }
}

export function filenSignInErrorMessage(error: unknown): string {
  const rawMessage =
    typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
      ? error.message.toLowerCase()
      : typeof error === "string"
        ? error.toLowerCase()
        : "";
  if (/(two.?factor|2fa|one.?time|verification code|authenticator|totp|\botp\b)/i.test(rawMessage)) {
    return "The two-factor code is missing or incorrect.";
  }
  if (/(network|fetch|timeout|timed out|connection|offline|socket|econn|enotfound)/i.test(rawMessage)) {
    return "No connection. Check your internet and try again.";
  }
  if (/(invalid|incorrect|wrong|credential|unauthori[sz]ed|status code 40[13])/i.test(rawMessage)) {
    return "Email or password is incorrect.";
  }
  return "Couldn't sign in. Check your details and try again.";
}
