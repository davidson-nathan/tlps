import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { preservePath } from "../../../scripts/preserve-path.mjs";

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

export function verifyMacPrebuild(directory, arch) {
  const addon = join(directory, "tlps_napi.node");
  const library = join(directory, "libtlps_c.1.dylib");
  const expectedArch = { x64: "x86_64", arm64: "arm64" }[arch];
  if (!expectedArch) throw new Error(`Unsupported macOS architecture: ${arch}`);
  const inspect = (command, args) => {
    const result = spawnSync(command, args, { encoding: "utf8" });
    if (result.error || result.status !== 0) {
      throw result.error ?? new Error(`${command} failed: ${result.stderr}`);
    }
    return result.stdout;
  };
  for (const file of [addon, library]) {
    if (!inspect("lipo", ["-archs", file]).trim().split(/\s+/).includes(expectedArch)) {
      throw new Error(`${file} does not contain ${expectedArch}`);
    }
  }
  const dependencies = inspect("otool", ["-L", addon]);
  const libraryId = inspect("otool", ["-D", library])
    .split("\n")
    .slice(1)
    .map((line) => line.trim());
  const commands = inspect("otool", ["-l", addon]);
  if (
    !dependencies.includes("@rpath/libtlps_c.1.dylib ") ||
    !libraryId.includes("@rpath/libtlps_c.1.dylib") ||
    !/cmd LC_RPATH[\s\S]*?path @loader_path \(offset/.test(commands)
  ) {
    throw new Error("macOS prebuild must use the bundled @rpath dylib and @loader_path");
  }
}

export async function main() {
  const linuxABI =
    process.platform === "linux" && !process.report?.getReport?.().header?.glibcVersionRuntime
      ? "musl"
      : "gnu";
  const key = targetKey(process.platform, process.arch, linuxABI);
  if (!supportedTargets.includes(key)) {
    throw new Error(
      `Unsupported prebuild target ${key}; supported targets: ${supportedTargets.join(", ")}`,
    );
  }

  const paths = discoverNodePaths(process.execPath, process.platform);
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const packageDir = resolve(scriptDir, "..");
  const nativeRoot = resolve(packageDir, "../../build/bindings/javascript");
  const buildDir = join(nativeRoot, key);
  const prebuildDir = join(nativeRoot, "prebuilds", key);
  preservePath(buildDir);
  const stagedDir = join(buildDir, "staged");
  mkdirSync(stagedDir, { recursive: true });

  const configureArgs = [
    "-S",
    join(packageDir, "native"),
    "-B",
    buildDir,
    "-DCMAKE_BUILD_TYPE=Release",
    "-DTLPS_BUILD_SHARED=ON",
    `-DTLPS_PREBUILD_DIR=${stagedDir}`,
    `-DNODE_INCLUDE_DIR=${paths.includeDir}`,
  ];
  if (paths.importLibrary) configureArgs.push(`-DNODE_IMPORT_LIBRARY=${paths.importLibrary}`);
  if (process.platform === "darwin") {
    const architecture = { x64: "x86_64", arm64: "arm64" }[process.arch];
    configureArgs.push(
      "-DCMAKE_OSX_DEPLOYMENT_TARGET=13.5",
      `-DCMAKE_OSX_ARCHITECTURES=${architecture}`,
    );
  }

  run("cmake", configureArgs);
  run("cmake", ["--build", buildDir, "--config", "Release", "--target", "tlps_stage_prebuild"]);

  const expectedLibrary = {
    linux: "libtlps_c.so.1",
    darwin: "libtlps_c.1.dylib",
    win32: "tlps_c.dll",
  }[process.platform];
  const files = readdirSync(stagedDir).sort();
  const expected = ["tlps_napi.node", expectedLibrary].sort();
  if (JSON.stringify(files) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected exactly ${expected.join(" and ")} in ${stagedDir}, found ${files.join(", ")}`,
    );
  }

  if (process.platform === "darwin") {
    // Sign the staged Mach-O files after copying, including on Apple Silicon.
    for (const name of ["libtlps_c.1.dylib", "tlps_napi.node"]) {
      run("codesign", ["--force", "--sign", "-", join(stagedDir, name)]);
      run("codesign", ["--verify", "--strict", join(stagedDir, name)]);
    }
  }
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `
    import { createRequire } from "node:module";
    const addon = createRequire(import.meta.url)(process.argv[1]);
    const version = addon.abiGetInfo()?.abiVersion;
    if (version?.major !== 1 || version?.minor !== 0) throw new Error("Unexpected TLPS ABI version");
  `,
    join(stagedDir, "tlps_napi.node"),
  ]);
  if (process.platform === "darwin") verifyMacPrebuild(stagedDir, process.arch);
  preservePath(prebuildDir);
  mkdirSync(dirname(prebuildDir), { recursive: true });
  renameSync(stagedDir, prebuildDir);
  console.log(`Built ${key} prebuild in ${prebuildDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
