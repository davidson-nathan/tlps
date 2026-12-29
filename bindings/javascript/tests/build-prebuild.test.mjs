import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  discoverNodePaths,
  nodePrefix,
  supportedTargets,
  targetKey,
} from "../scripts/build-prebuild.mjs";
import { fileURLToPath } from "node:url";
import { moveToBackup, preservePath } from "../../../scripts/preserve-path.mjs";

test("backup moves across filesystem boundaries", () => {
  const root = mkdtempSync(join(tmpdir(), "tlps-backup-test-"));
  try {
    const source = join(root, "source");
    const destination = join(root, "backup");
    mkdirSync(source);
    writeFileSync(join(source, "file"), "preserved");
    moveToBackup(source, destination, () => {
      throw Object.assign(new Error("cross-device"), { code: "EXDEV" });
    });
    assert.equal(existsSync(source), false);
    assert.equal(readFileSync(join(destination, "file"), "utf8"), "preserved");
  } finally {
    preservePath(root);
  }
});

test("prebuild keys match the supported package targets", () => {
  assert.deepEqual(supportedTargets, [
    "linux-x64-gnu",
    "linux-arm64-gnu",
    "darwin-x64",
    "darwin-arm64",
    "win32-x64",
  ]);
  assert.equal(targetKey("linux", "x64"), "linux-x64-gnu");
  assert.equal(targetKey("linux", "arm64"), "linux-arm64-gnu");
  assert.equal(targetKey("darwin", "arm64"), "darwin-arm64");
});

test("Node prefix discovery follows the executable layout per platform", () => {
  const prefix = join(tmpdir(), "node-prefix");
  assert.equal(nodePrefix(join(prefix, "bin", "node"), "linux"), prefix);
  assert.equal(nodePrefix(join(prefix, "bin", "node"), "darwin"), prefix);
  const windowsExecutable = join(prefix, "node.exe");
  assert.equal(nodePrefix(windowsExecutable, "win32"), dirname(windowsExecutable));
});

test("Node header and import-library discovery reports missing files precisely", () => {
  const prefix = mkdtempSync(join(tmpdir(), "tlps-node-layout-"));
  try {
    const includeDir = join(prefix, "include", "node");
    mkdirSync(includeDir, { recursive: true });
    writeFileSync(join(includeDir, "node_api.h"), "");
    writeFileSync(join(prefix, "node.lib"), "");

    assert.deepEqual(discoverNodePaths(join(prefix, "bin", "node"), "linux"), {
      prefix,
      includeDir,
      importLibrary: undefined,
    });
    assert.equal(
      discoverNodePaths(join(prefix, "node.exe"), "win32").importLibrary,
      join(prefix, "node.lib"),
    );
    assert.throws(
      () => discoverNodePaths(join(prefix, "missing", "node.exe"), "win32"),
      /Node\.js header not found/,
    );

    preservePath(join(prefix, "node.lib"));
    assert.throws(
      () => discoverNodePaths(join(prefix, "node.exe"), "win32"),
      /Node\.js import library not found; searched:/,
    );
  } finally {
    preservePath(prefix);
  }
});

test("prebuild staging succeeds on consecutive builds", () => {
  const script = fileURLToPath(new URL("../scripts/build-prebuild.mjs", import.meta.url));
  const packageDir = fileURLToPath(new URL("..", import.meta.url));
  const target = targetKey(process.platform, process.arch);
  const library =
    process.platform === "linux"
      ? "libtlps_c.so.1"
      : process.platform === "darwin"
        ? "libtlps_c.1.dylib"
        : "tlps_c.dll";

  for (let run = 0; run < 2; run++) {
    const result = spawnSync(process.execPath, [script], { cwd: packageDir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      readdirSync(
        new URL(`../../../build/bindings/javascript/prebuilds/${target}`, import.meta.url),
      ).sort(),
      [library, "tlps_napi.node"].sort(),
    );
  }
});
