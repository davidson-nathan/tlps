import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

export const supportedTargets = [
  "linux-x64-gnu",
  "linux-arm64-gnu",
  "darwin-x64",
  "darwin-arm64",
  "win32-x64",
];

export function targetKey(platform, arch, linuxABI = "gnu") {
  return platform === "linux" ? `${platform}-${arch}-${linuxABI}` : `${platform}-${arch}`;
}

export function nodePrefix(execPath, platform) {
  const executableDirectory = dirname(execPath);
  return platform === "win32" ? executableDirectory : dirname(executableDirectory);
}

export function discoverNodePaths(execPath, platform) {
  const prefix = nodePrefix(execPath, platform);
  const includeDir = join(prefix, "include", "node");
  const header = join(includeDir, "node_api.h");
  if (!existsSync(header)) {
    throw new Error(`Node.js header not found at ${header}`);
  }

  let importLibrary;
  if (platform === "win32") {
    const candidates = [join(prefix, "node.lib"), join(includeDir, "node.lib")];
    importLibrary = candidates.find(existsSync);
    if (!importLibrary) {
      throw new Error(`Node.js import library not found; searched: ${candidates.join(", ")}`);
    }
  }

  return { prefix, includeDir, importLibrary };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with status ${result.status}`);
  }
}

export function main() {
  const linuxABI = process.platform === "linux"
    && !process.report?.getReport?.().header?.glibcVersionRuntime
    ? "musl"
    : "gnu";
  const key = targetKey(process.platform, process.arch, linuxABI);
  if (!supportedTargets.includes(key)) {
    throw new Error(`Unsupported prebuild target ${key}; supported targets: ${supportedTargets.join(", ")}`);
  }

  const paths = discoverNodePaths(process.execPath, process.platform);
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const packageDir = resolve(scriptDir, "..");
  const buildDir = join(packageDir, "build", key);
  const prebuildDir = join(packageDir, "prebuilds", key);
  rmSync(prebuildDir, { recursive: true, force: true });
  mkdirSync(prebuildDir, { recursive: true });

  const configureArgs = [
    "-S", join(packageDir, "native"),
    "-B", buildDir,
    "-DCMAKE_BUILD_TYPE=Release",
    "-DTLPS_BUILD_SHARED=ON",
    `-DTLPS_PREBUILD_DIR=${prebuildDir}`,
    `-DNODE_INCLUDE_DIR=${paths.includeDir}`,
  ];
  if (paths.importLibrary) configureArgs.push(`-DNODE_IMPORT_LIBRARY=${paths.importLibrary}`);
  if (process.platform === "darwin") configureArgs.push("-DCMAKE_OSX_DEPLOYMENT_TARGET=13.5");

  run("cmake", configureArgs);
  run("cmake", ["--build", buildDir, "--config", "Release", "--target", "tlps_stage_prebuild"]);

  const expectedLibrary = {
    linux: "libtlps_c.so.1",
    darwin: "libtlps_c.1.dylib",
    win32: "tlps_c.dll",
  }[process.platform];
  const files = readdirSync(prebuildDir).sort();
  const expected = ["tlps_napi.node", expectedLibrary].sort();
  if (JSON.stringify(files) !== JSON.stringify(expected)) {
    throw new Error(`Expected exactly ${expected.join(" and ")} in ${prebuildDir}, found ${files.join(", ")}`);
  }

  const require = createRequire(import.meta.url);
  const addon = require(join(prebuildDir, "tlps_napi.node"));
  const version = addon.abiGetInfo()?.abiVersion;
  if (version?.major !== 1 || version?.minor !== 0) {
    throw new Error(`Unexpected TLPS ABI version: ${JSON.stringify(version)}`);
  }
  console.log(`Built ${key} prebuild in ${prebuildDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
