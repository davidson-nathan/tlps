// Assemble the npm package from already-built native prebuilds.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  existsSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validatePrebuilds } from "../bindings/javascript/scripts/validate-prebuilds.mjs";
import { preservePath } from "../scripts/preserve-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "bindings/javascript");
const prebuilds = join(root, "build/bindings/javascript/prebuilds");
const output = join(root, "build/npm");
const args = process.argv.slice(2);

try {
  if (args.some((arg) => !["--all", "--no-pack"].includes(arg))) {
    throw new Error("Usage: node tools/package-release.mjs [--all] [--no-pack]");
  }
  const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  if (process.env.TLPS_PACKAGE_VERSION) manifest.version = process.env.TLPS_PACKAGE_VERSION;
  const targets = readdirSync(prebuilds);
  const stagingRoot = join(root, "build/staging");
  mkdirSync(stagingRoot, { recursive: true });
  const stage = mkdtempSync(join(stagingRoot, "npm-"));

  for (const name of ["src", "README.md", "scripts/validate-prebuilds.mjs"]) {
    cpSync(join(source, name), join(stage, name), { recursive: true });
  }
  const wasm = join(source, "wasm-dist");
  const hasWasm = ["index.mjs", "binding.wasm"].every((name) => existsSync(join(wasm, name)));
  if (args.includes("--all") && !hasWasm) {
    throw new Error(
      "Missing browser bundle. Run npm ci and npm run build:wasm in bindings/javascript.",
    );
  }
  if (hasWasm) {
    cpSync(wasm, join(stage, "wasm-dist"), { recursive: true });
    mkdirSync(join(stage, "wasm"));
    cpSync(join(source, "wasm/entry.d.mts"), join(stage, "wasm/entry.d.mts"));
  } else {
    delete manifest.exports["./wasm"];
    delete manifest.exports["."].browser;
    manifest.files = manifest.files.filter((name) => !name.startsWith("wasm"));
  }
  delete manifest.scripts["build:wasm"];
  delete manifest.scripts["test:wasm"];
  delete manifest.devDependencies;
  cpSync(join(root, "LICENSE"), join(stage, "LICENSE"));
  cpSync(prebuilds, join(stage, "prebuilds"), { recursive: true });
  writeFileSync(join(stage, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  if (args.includes("--all")) await validatePrebuilds(stage);
  else await validatePrebuilds(stage, targets);

  preservePath(output);
  renameSync(stage, output);
  console.log(`Assembled npm package in ${output}`);

  if (!args.includes("--no-pack")) {
    const destination = process.env.TLPS_NPM_OUTPUT || join(root, "dist/npm");
    mkdirSync(destination, { recursive: true });
    const archive = `${manifest.name.replace(/^@/, "").replace(/\//g, "-")}-${manifest.version}.tgz`;
    const asset = `tlps-npm-${manifest.version}.tgz`;
    preservePath(join(destination, asset));
    execFileSync("npm", ["pack", "--ignore-scripts"], {
      cwd: output,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    renameSync(join(output, archive), join(destination, asset));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
