import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { preservePath } from "../../scripts/preserve-path.mjs";

const packageDir = dirname(fileURLToPath(import.meta.url));
const repositoryDir = resolve(packageDir, "../..");

export const runtimeFiles = [
  "out/workspace-symbols.js",
  "out/analysis.js",
  "out/cli-client.js",
  "out/document-tools.js",
  "out/query-panel.js",
  "out/toolkit.js",
  "out/quick-fixes.js",
  "out/completions.js",
  "out/diagnostic-guidance.js",
  "out/diagnostics.js",
  "out/engine-worker.js",
  "out/engine.js",
  "out/extension.js",
  "out/format.js",
  "out/hover.js",
  "out/inlay-hints.js",
  "out/lexer.js",
  "out/navigation.js",
  "out/positions.js",
  "out/schema-view.js",
  "out/schema.js",
  "out/semantic-tokens.js",
  "out/signature-help.js",
  "out/status.js",
  "out/symbols.js",
  "out/syntax.js",
  "out/type-vocabulary.js",
];

const targets = {
  "linux-x64": "linux-x64-gnu",
  "linux-arm64": "linux-arm64-gnu",
  "darwin-x64": "darwin-x64",
  "darwin-arm64": "darwin-arm64",
  "win32-x64": "win32-x64",
};

const targetFiles = {
  "linux-x64": ["tlps_napi.node", "libtlps_c.so.1"],
  "linux-arm64": ["tlps_napi.node", "libtlps_c.so.1"],
  "darwin-x64": ["tlps_napi.node", "libtlps_c.1.dylib"],
  "darwin-arm64": ["tlps_napi.node", "libtlps_c.1.dylib"],
  "win32-x64": ["tlps_napi.node", "tlps_c.dll"],
};

function hostTarget() {
  if (process.platform === "linux") {
    if (!process.report?.getReport?.().header?.glibcVersionRuntime) {
      throw new Error("VS Code packages do not support musl Linux");
    }
    return `linux-${process.arch}`;
  }
  if (process.platform === "darwin" || process.platform === "win32") {
    return `${process.platform}-${process.arch}`;
  }
  throw new Error(`Unsupported VS Code packaging platform: ${process.platform}-${process.arch}`);
}

function parseArguments(args) {
  let target = process.env.VS_CODE_TARGET ?? hostTarget();
  let version = process.env.VS_CODE_VERSION || undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--target" || arg === "--version") {
      const value = args[++index];
      if (!value) throw new Error(`${arg} requires a value`);
      if (arg === "--target") target = value;
      else version = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!Object.hasOwn(targets, target)) throw new Error(`Unsupported VS Code target: ${target}`);
  return { target, version };
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
}

function stage(target, version) {
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  const packageVersion = version ?? manifest.version;
  if (!/^[0-9A-Za-z.+-]+$/.test(packageVersion)) throw new Error(`Invalid extension version: ${packageVersion}`);

  const stageDir = join(repositoryDir, "build", "staging", "vscode", target);
  const outputDir = join(repositoryDir, "dist", "vscode", target);
  preservePath(stageDir);
  mkdirSync(stageDir, { recursive: true });
  mkdirSync(outputDir, { recursive: true });

  run(process.execPath, [join(packageDir, "node_modules", "typescript", "bin", "tsc"), "-p", ".",
    "--outDir", join(stageDir, "out")], packageDir);

  for (const file of runtimeFiles) {
    const source = join(stageDir, file);
    if (!existsSync(source) || !statSync(source).isFile()) throw new Error(`Compiled runtime file is missing: ${file}`);
  }

  for (const file of [
    "language-configuration.json",
    "syntaxes/tlps.tmLanguage.json",
    "snippets/tlps.json",
    "icons/tlps-light-tab.png",
    "icons/tlps-dark-tab.png",
    "README.md",
    "LICENSE",
    ".vscodeignore",
  ]) {
    const destination = join(stageDir, file);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(packageDir, file), destination);
  }
  mkdirSync(join(stageDir, "icons"), { recursive: true });
  copyFileSync(join(repositoryDir, "icons/512px/tlps-language.png"), join(stageDir, "icons/tlps-language.png"));
  if (existsSync(join(repositoryDir, "CHANGELOG.md"))) {
    copyFileSync(join(repositoryDir, "CHANGELOG.md"), join(stageDir, "CHANGELOG.md"));
  }

  manifest.version = packageVersion;
  manifest.icon = "./icons/tlps-language.png";
  manifest.contributes.languages[0].icon = {
    light: "./icons/tlps-light-tab.png",
    dark: "./icons/tlps-dark-tab.png",
  };
  delete manifest.scripts;
  delete manifest.devDependencies;
  delete manifest.overrides;
  writeJson(join(stageDir, "package.json"), manifest);

  const bindingTarget = targets[target];
  const prebuildDir = join(repositoryDir, "build/bindings/javascript/prebuilds", bindingTarget);
  const engineSource = join(repositoryDir, "bindings/javascript/src");
  if (!existsSync(prebuildDir)) throw new Error(`Binding prebuild directory is missing: ${prebuildDir}`);
  cpSync(engineSource, join(stageDir, "engine/src"), { recursive: true });
  cpSync(prebuildDir, join(stageDir, "engine/prebuilds", bindingTarget), { recursive: true });
  for (const file of targetFiles[target]) {
    const nativePath = join(stageDir, "engine/prebuilds", bindingTarget, file);
    if (!existsSync(nativePath)) throw new Error(`Native runtime file is missing: ${nativePath}`);
    chmodSync(nativePath, 0o755);
  }

  if (target === hostTarget()) {
    run(process.execPath, [
      "--input-type=module",
      "-e",
      "const binding = await import('./engine/src/index.mjs'); const document = binding.parse('const packaged = 1;'); document.close();",
    ], stageDir);
  }

  const vsce = join(packageDir, "node_modules", "@vscode", "vsce", "vsce");
  const output = join(outputDir, `tlps-${packageVersion}-${target}.vsix`);
  preservePath(output);
  run(process.execPath, [vsce, "package", "--no-dependencies", "--target", target, "--out", output], stageDir);
  return output;
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { target, version } = parseArguments(process.argv.slice(2));
    const output = stage(target, version);
    console.log(output);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
