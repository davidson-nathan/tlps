import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const targets = ["linux-x64-gnu", "linux-arm64-gnu", "darwin-x64", "darwin-arm64", "win32-x64"];

function fail(message) {
  throw new Error(`Package release validation failed: ${message}`);
}

export async function validatePrebuilds(
  packageDir = dirname(dirname(fileURLToPath(import.meta.url))),
  expectedTargets = targets,
) {
  const packageJSON = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"));
  const prebuildDir = join(packageDir, "prebuilds");
  if (
    packageJSON.name !== "@nathansan/tlps" ||
    !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(packageJSON.version)
  ) {
    fail("expected @nathansan/tlps with a release version");
  }
  const exports = packageJSON.exports ?? {};
  const keys = Object.keys(exports);
  if (
    ![".", ".,./wasm"].includes(keys.join(",")) ||
    exports["."]?.default !== "./src/index.mjs" ||
    exports["."]?.types !== "./src/index.d.mts" ||
    (exports["."].browser &&
      (exports["."].browser.default !== "./wasm-dist/index.mjs" ||
        exports["."].browser.types !== "./wasm/entry.d.mts")) ||
    Boolean(exports["."].browser) !== Boolean(exports["./wasm"]) ||
    (exports["./wasm"] &&
      (exports["./wasm"].default !== "./wasm-dist/index.mjs" ||
        exports["./wasm"].types !== "./wasm/entry.d.mts"))
  ) {
    fail("the package must expose the supported root and optional Wasm entrypoints");
  }

  const actualTargets = (await readdir(prebuildDir)).sort();
  if (
    !expectedTargets.length ||
    new Set(expectedTargets).size !== expectedTargets.length ||
    expectedTargets.some((target) => !targets.includes(target)) ||
    JSON.stringify(actualTargets) !== JSON.stringify([...expectedTargets].sort())
  ) {
    fail(
      `expected prebuild targets ${expectedTargets.join(", ")}, found ${actualTargets.join(", ")}`,
    );
  }

  for (const target of expectedTargets) {
    const library = target.startsWith("linux-")
      ? "libtlps_c.so.1"
      : target.startsWith("darwin-")
        ? "libtlps_c.1.dylib"
        : "tlps_c.dll";
    const directory = join(prebuildDir, target);
    let files;
    try {
      files = (await readdir(directory)).sort();
    } catch (error) {
      fail(`cannot read ${target}: ${error.message}`);
    }
    const expected = ["tlps_napi.node", library].sort();
    if (JSON.stringify(files) !== JSON.stringify(expected)) {
      fail(`${target} must contain exactly ${expected.join(" and ")}, found ${files.join(", ")}`);
    }
    for (const name of expected) {
      const path = join(directory, name);
      let details;
      try {
        details = await stat(path);
      } catch (error) {
        fail(`${target}/${name} is unavailable: ${error.message}`);
      }
      if (!details.isFile() || details.size === 0)
        fail(`${target}/${name} must be a non-empty file`);
    }
  }
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await validatePrebuilds();
    console.log("Package release validation passed for all five prebuild targets.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
