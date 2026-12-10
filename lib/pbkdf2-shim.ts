import { Buffer } from "buffer";
import { pbkdf2 as noblePbkdf2, pbkdf2Async as noblePbkdf2Async } from "@noble/hashes/pbkdf2";
import { sha512 } from "@noble/hashes/sha512";
import { isAvailable, pbkdf2Sha512Native } from "../modules/native-pbkdf2";

type Pbkdf2Hash = Parameters<typeof noblePbkdf2>[0];
type Pbkdf2Input = Parameters<typeof noblePbkdf2>[1];
type Pbkdf2Options = Parameters<typeof noblePbkdf2>[3];
export type Pbkdf2ExecutionMode = "not-run" | "native" | "javascript-fallback";

let executionMode: Pbkdf2ExecutionMode = "not-run";
let nativeSelfTest: Promise<boolean> | null = null;
const modeListeners = new Set<() => void>();

export function getPbkdf2ExecutionMode(): Pbkdf2ExecutionMode {
  return executionMode;
}

export function subscribeToPbkdf2ExecutionMode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => modeListeners.delete(listener);
}

function setExecutionMode(mode: Pbkdf2ExecutionMode): void {
  if (executionMode === mode) return;
  executionMode = mode;
  modeListeners.forEach((listener) => listener());
}

function toNobleBytes(input: Pbkdf2Input): Uint8Array {
  return typeof input === "string" ? Uint8Array.from(Buffer.from(input, "utf8")) : input;
}

function equalBytes(first: Uint8Array, second: Uint8Array): boolean {
  if (first.length !== second.length) return false;
  let difference = 0;
  for (let index = 0; index < first.length; index += 1) difference |= first[index] ^ second[index];
  return difference === 0;
}

async function nativePassedSelfTest(): Promise<boolean> {
  if (executionMode === "native") return true;
  if (executionMode === "javascript-fallback") return false;
  if (!isAvailable()) {
    setExecutionMode("javascript-fallback");
    return false;
  }
  if (!nativeSelfTest) {
    nativeSelfTest = (async () => {
      try {
        const password = Buffer.from("native-pbkdf2-self-test", "utf8");
        const salt = Buffer.from("filen-pbkdf2-self-test-salt", "utf8");
        const [nativeResult, nobleResult] = await Promise.all([
          pbkdf2Sha512Native(password, salt, 1000, 64),
          noblePbkdf2Async(sha512, password, salt, { c: 1000, dkLen: 64 }),
        ]);
        const matches = equalBytes(nativeResult, nobleResult);
        setExecutionMode(matches ? "native" : "javascript-fallback");
        return matches;
      } catch {
        setExecutionMode("javascript-fallback");
        return false;
      }
    })();
  }
  return nativeSelfTest;
}

export function pbkdf2(hash: Pbkdf2Hash, password: Pbkdf2Input, salt: Pbkdf2Input, options: Pbkdf2Options): Uint8Array {
  setExecutionMode("javascript-fallback");
  return noblePbkdf2(hash, password, salt, options);
}

export async function pbkdf2Async(
  hash: Pbkdf2Hash,
  password: Pbkdf2Input,
  salt: Pbkdf2Input,
  options: Pbkdf2Options,
): Promise<Uint8Array> {
  if (hash !== sha512) {
    setExecutionMode("javascript-fallback");
    return noblePbkdf2Async(hash, password, salt, options);
  }

  let nativeReady = false;
  try {
    nativeReady = await nativePassedSelfTest();
  } catch {
    setExecutionMode("javascript-fallback");
  }
  if (!nativeReady) {
    return noblePbkdf2Async(hash, password, salt, options);
  }

  try {
    return await pbkdf2Sha512Native(
      toNobleBytes(password),
      toNobleBytes(salt),
      options.c,
      options.dkLen ?? 32,
    );
  } catch {
    setExecutionMode("javascript-fallback");
    return noblePbkdf2Async(hash, password, salt, options);
  }
}
