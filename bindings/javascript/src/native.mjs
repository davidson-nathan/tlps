import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const supportedTargets = [
  "linux-x64-gnu",
  "linux-arm64-gnu",
  "darwin-x64",
  "darwin-arm64",
  "win32-x64",
];
const glibcVersion =
  process.platform === "linux"
    ? process.report?.getReport?.().header?.glibcVersionRuntime
    : undefined;
const key =
  process.platform === "linux"
    ? `${process.platform}-${process.arch}-${glibcVersion ? "gnu" : "musl"}`
    : `${process.platform}-${process.arch}`;

if (process.platform === "linux" && !glibcVersion) {
  const error = new Error(`TLPS prebuilds do not support musl Linux (${key})`);
  error.code = "ERR_TLPS_UNSUPPORTED_TARGET";
  throw error;
}

if (!supportedTargets.includes(key)) {
  const error = new Error(
    `Unsupported TLPS native target ${key}; supported targets: ${supportedTargets.join(", ")}`,
  );
  error.code = "ERR_TLPS_UNSUPPORTED_TARGET";
  throw error;
}

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
// Source checkouts keep native build outputs outside the JavaScript package.
const nativeRoot = existsSync(join(packageDir, "native", "CMakeLists.txt"))
  ? join(packageDir, "../../build/bindings/javascript")
  : packageDir;
const addonPath = join(nativeRoot, "prebuilds", key, "tlps_napi.node");
if (!existsSync(addonPath)) {
  const error = new Error(`TLPS prebuild is missing for ${key}: ${addonPath}`);
  error.code = "ERR_TLPS_PREBUILD_NOT_FOUND";
  throw error;
}

let native;
try {
  native = createRequire(import.meta.url)(addonPath);
} catch (cause) {
  const error = new Error(`Unable to load the TLPS prebuild for ${key} from ${addonPath}`, {
    cause,
  });
  error.code = "ERR_TLPS_PREBUILD_LOAD_FAILED";
  throw error;
}

export { native };
