import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { preservePath } from "../../../scripts/preserve-path.mjs";
import { validatePrebuilds } from "../scripts/validate-prebuilds.mjs";

const packageDir = resolve(fileURLToPath(new URL("../../../build/npm/", import.meta.url)));
const targets = ["linux-x64-gnu", "linux-arm64-gnu", "darwin-x64", "darwin-arm64", "win32-x64"];
const hostTarget =
  process.platform === "linux"
    ? `linux-${process.arch}-gnu`
    : `${process.platform}-${process.arch}`;

test("package links use the current GitHub repository", () => {
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  const repository = "https://github.com/davidson-nathan/tlps";
  assert.equal(manifest.repository.url, `git+${repository}.git`);
  assert.equal(manifest.repository.directory, "bindings/javascript");
  assert.equal(manifest.homepage, `${repository}#readme`);
  assert.equal(manifest.bugs.url, `${repository}/issues`);
});

test("release validation requires the Linux ARM64 prebuild", async () => {
  const root = mkdtempSync(join(tmpdir(), "tlps-release-validation-"));
  try {
    cpSync(join(packageDir, "package.json"), join(root, "package.json"));
    for (const target of targets.filter((key) => key !== "linux-arm64-gnu")) {
      mkdirSync(join(root, "prebuilds", target), { recursive: true });
    }
    await assert.rejects(validatePrebuilds(root), /expected prebuild targets .*linux-arm64-gnu/);
  } finally {
    preservePath(root);
  }
});

test("local release validation accepts only the requested supported targets", async () => {
  const root = mkdtempSync(join(tmpdir(), "tlps-local-validation-"));
  try {
    cpSync(join(packageDir, "package.json"), join(root, "package.json"));
    const target = "linux-x64-gnu";
    const directory = join(root, "prebuilds", target);
    mkdirSync(directory, { recursive: true });
    for (const file of ["tlps_napi.node", "libtlps_c.so.1"]) {
      writeFileSync(join(directory, file), "fixture");
    }
    assert.equal(await validatePrebuilds(root, [target]), true);
    await assert.rejects(validatePrebuilds(root), /expected prebuild targets/);
    await assert.rejects(validatePrebuilds(root, []), /expected prebuild targets/);
    await assert.rejects(validatePrebuilds(root, ["unsupported"]), /expected prebuild targets/);
    writeFileSync(join(directory, "unexpected"), "fixture");
    await assert.rejects(validatePrebuilds(root, [target]), /must contain exactly/);
  } finally {
    preservePath(root);
  }
});

function node(source) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", source], {
    encoding: "utf8",
  });
}

function checkPackage(packageTargets) {
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  assert.equal(manifest.name, "@nathansan/tlps");
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
  assert.equal(manifest.license, "Apache-2.0");
  assert.equal(manifest.exports["."].types, "./src/index.d.mts");
  assert.equal(manifest.exports["."].default, "./src/index.mjs");
  assert.equal(manifest.engines.node, ">=24");
  assert.equal(manifest.dependencies, undefined);
  const hasWasm = existsSync(join(packageDir, "wasm-dist", "binding.wasm"));
  assert.deepEqual(Object.keys(manifest.exports), hasWasm ? [".", "./wasm"] : ["."]);
  assert.deepEqual(
    manifest.exports["."].browser,
    hasWasm ? { types: "./wasm/entry.d.mts", default: "./wasm-dist/index.mjs" } : undefined,
  );
  assert.deepEqual(manifest.files, [
    "src",
    "prebuilds",
    "scripts/validate-prebuilds.mjs",
    "LICENSE",
    "README.md",
    ...(hasWasm ? ["wasm/entry.d.mts", "wasm-dist/"] : []),
  ]);
  assert.deepEqual(
    Object.keys(manifest.scripts).sort(),
    ["format", "format:check", "pack:local", "prepublishOnly"].sort(),
  );

  for (const target of packageTargets) {
    const directory = join(packageDir, "prebuilds", target);
    assert.ok(existsSync(directory), `missing prebuild directory for ${target}`);
    const library = target.startsWith("linux-")
      ? "libtlps_c.so.1"
      : target.startsWith("darwin-")
        ? "libtlps_c.1.dylib"
        : "tlps_c.dll";
    assert.deepEqual(
      readdirSync(directory).sort(),
      [library, "tlps_napi.node"].sort(),
      `incomplete prebuild directory for ${target}`,
    );
  }

  const result = spawnSync(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["pack", "--dry-run", "--json"],
    { cwd: packageDir, encoding: "utf8", shell: process.platform === "win32" },
  );
  assert.equal(result.status, 0, result.stderr);
  const files = new Set(JSON.parse(result.stdout)[0].files.map((file) => file.path));
  for (const required of [
    ...(hasWasm ? ["wasm/entry.d.mts", "wasm-dist/index.mjs", "wasm-dist/binding.wasm"] : []),
    "package.json",
    "README.md",
    "LICENSE",
    "src/index.mjs",
    "src/index.d.mts",
    "src/native.mjs",
    "src/codec.mjs",
    "src/guards.mjs",
    "src/codec.d.mts",
    "src/guards.d.mts",
    "src/types.d.mts",
    "scripts/validate-prebuilds.mjs",
  ])
    assert.ok(files.has(required), `missing ${required}`);
  for (const target of packageTargets) {
    assert.ok(files.has(`prebuilds/${target}/tlps_napi.node`), `missing addon for ${target}`);
    const library = target.startsWith("linux-")
      ? "libtlps_c.so.1"
      : target.startsWith("darwin-")
        ? "libtlps_c.1.dylib"
        : "tlps_c.dll";
    assert.ok(files.has(`prebuilds/${target}/${library}`), `missing shared library for ${target}`);
  }
  for (const file of files) {
    if (file !== "scripts/validate-prebuilds.mjs")
      assert.doesNotMatch(file, /^(native|tests|build|scripts)\//);
    assert.notEqual(file, "tsconfig.json");
  }
  assert.equal(
    readFileSync(join(packageDir, "LICENSE"), "utf8"),
    readFileSync(resolve(packageDir, "../../LICENSE"), "utf8"),
  );
}

test("the package tarball contains public entrypoints and the host prebuild", () => {
  assert.ok(targets.includes(hostTarget), `unsupported test host ${hostTarget}`);
  checkPackage([hostTarget]);
});

test("the package tarball contains prebuilds for all platforms", () => {
  checkPackage(targets);
});

test("the native addon loads from a relocated package copy and fails without its library", () => {
  const target = hostTarget;
  assert.ok(targets.includes(target), `unsupported test host ${target}`);
  const sourcePrebuild = join(packageDir, "prebuilds", target);
  const addon = join(sourcePrebuild, "tlps_napi.node");
  assert.ok(existsSync(addon), `missing ${addon}`);

  const root = mkdtempSync(join(tmpdir(), "tlps-package-"));
  const packageCopy = join(root, "node_modules", "@nathansan", "tlps");
  const prebuildCopy = join(packageCopy, "prebuilds", target);
  try {
    cpSync(join(packageDir, "src"), join(packageCopy, "src"), { recursive: true });
    cpSync(sourcePrebuild, prebuildCopy, { recursive: true });
    cpSync(join(packageDir, "package.json"), join(packageCopy, "package.json"));
    const imported = node(`
      import { parse, canonical } from ${JSON.stringify(pathToFileURL(join(packageCopy, "src", "index.mjs")).href)};
      const doc = parse("const answer = 42;");
      if (!canonical(doc).includes("answer")) process.exit(1);
      doc.close();
    `);
    assert.equal(imported.status, 0, imported.stderr);

    const library = readdirSync(prebuildCopy).find((name) => name !== "tlps_napi.node");
    assert.ok(library);
    preservePath(join(prebuildCopy, library));
    {
      const failed = node(`
        try { await import(${JSON.stringify(pathToFileURL(join(packageCopy, "src", "native.mjs")).href)}); process.exit(1); }
        catch (error) {
          if (error.code !== "ERR_TLPS_PREBUILD_LOAD_FAILED") process.exit(2);
        }
      `);
      assert.equal(failed.status, 0, failed.stderr);
    }
  } finally {
    preservePath(root);
  }
});
