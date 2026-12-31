"""Verify the contents and native runtime of a packaged TLPS VSIX."""

import argparse
import json
import re
import stat
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path, PurePosixPath

TARGETS = {
    "linux-x64": ("linux-x64-gnu", ("tlps_napi.node", "libtlps_c.so.1")),
    "linux-arm64": ("linux-arm64-gnu", ("tlps_napi.node", "libtlps_c.so.1")),
    "darwin-x64": ("darwin-x64", ("tlps_napi.node", "libtlps_c.1.dylib")),
    "darwin-arm64": ("darwin-arm64", ("tlps_napi.node", "libtlps_c.1.dylib")),
    "win32-x64": ("win32-x64", ("tlps_napi.node", "tlps_c.dll")),
}
RUNTIME_FILES = {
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
    "out/schema.js",
    "out/schema-view.js",
    "out/semantic-tokens.js",
    "out/signature-help.js",
    "out/status.js",
    "out/symbols.js",
    "out/syntax.js",
    "out/type-vocabulary.js",
}
ENGINE_MODULES = {
    "codec.mjs",
    "convert.mjs",
    "document.mjs",
    "encode.mjs",
    "errors.mjs",
    "guards.mjs",
    "index.mjs",
    "native.mjs",
    "numbers.mjs",
    "schema.mjs",
    "value.mjs",
}


def fail(message):
    raise ValueError(message)


def check_engine_modules(modules, origin):
    missing = sorted(ENGINE_MODULES - modules)
    unexpected = sorted(modules - ENGINE_MODULES)
    if missing or unexpected:
        fail(f"{origin} engine modules differ from the allowlist "
             f"(missing: {missing}, unexpected: {unexpected})")


def check_engine_source():
    source = Path(__file__).resolve().parents[3] / "bindings" / "javascript" / "src"
    modules = {path.relative_to(source).as_posix() for path in source.rglob("*.mjs") if path.is_file()}
    check_engine_modules(modules, "JavaScript source")
    print("VSIX engine allowlist matches JavaScript source")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vsix", type=Path, nargs="?")
    parser.add_argument("--check-source", action="store_true", help="Check the allowlist against source files")
    args = parser.parse_args()
    if args.check_source == (args.vsix is not None):
        parser.error("provide either a VSIX path or --check-source")
    if args.check_source:
        check_engine_source()
        return
    path = args.vsix.resolve()
    if not path.is_file():
        fail(f"VSIX does not exist: {path}")
    match = next(
        (
            (path.name.removeprefix("tlps-").removesuffix(f"-{target}.vsix"), target)
            for target in TARGETS
            if path.name.startswith("tlps-") and path.name.endswith(f"-{target}.vsix")
        ),
        None,
    )
    if match is None:
        fail(f"Unexpected VSIX filename: {path.name}")
    version, target = match
    if not re.fullmatch(r"[0-9A-Za-z.+-]+", version):
        fail(f"Unexpected VSIX filename: {path.name}")
    if target not in TARGETS:
        fail(f"Unsupported VS Code target: {target}")

    with zipfile.ZipFile(path) as archive:
        names = set(archive.namelist())
        manifest_path = "extension/package.json"
        if manifest_path not in names:
            fail("VSIX is missing extension/package.json")
        manifest = json.loads(archive.read(manifest_path))
        if manifest.get("name") != "tlps" or manifest.get("publisher") != "nathansan":
            fail("VSIX extension identity is not nathansan.tlps")
        repository = "https://github.com/davidson-nathan/tlps"
        if manifest.get("repository", {}).get("url") != f"{repository}.git":
            fail("VSIX repository URL does not match the current GitHub repository")
        if manifest.get("repository", {}).get("directory") != "editors/vscode":
            fail("VSIX repository directory is incorrect")
        if manifest.get("homepage") != f"{repository}#readme":
            fail("VSIX homepage does not match the repository")
        if manifest.get("bugs", {}).get("url") != f"{repository}/issues":
            fail("VSIX issues URL does not match the current GitHub repository")
        if manifest.get("version") != version:
            fail("VSIX filename and manifest versions differ")
        vsix_manifest_path = "extension.vsixmanifest"
        if vsix_manifest_path not in names:
            fail("VSIX is missing extension.vsixmanifest")
        vsix_manifest = ET.fromstring(archive.read(vsix_manifest_path))
        target_property = next(
            (
                item.attrib.get("Value")
                for item in vsix_manifest.iter()
                if item.attrib.get("Id") == "Microsoft.VisualStudio.Code.TargetPlatform"
            ),
            None,
        )
        identity = next(
            (item for item in vsix_manifest.iter() if item.tag.rsplit("}", 1)[-1] == "Identity"),
            None,
        )
        target_platform = identity.attrib.get("TargetPlatform") if identity is not None else None
        if target_platform and target_property and target_platform != target_property:
            fail("VSIX target platform declarations differ")
        target_platform = target_platform or target_property
        if target_platform != target:
            fail("VSIX target and TargetPlatform differ")

        runtime_paths = {f"extension/{item}" for item in RUNTIME_FILES}
        missing = sorted(runtime_paths - names)
        if missing:
            fail(f"VSIX is missing runtime modules: {', '.join(missing)}")
        for name in names:
            if name.startswith("extension/") and (
                "/test/" in name or name.endswith((".ts", ".map"))
            ):
                fail(f"VSIX contains a development file: {name}")

        icon_paths = [manifest.get("icon")]
        for language in manifest.get("contributes", {}).get("languages", []):
            icon = language.get("icon", {})
            icon_paths.extend(icon.values() if isinstance(icon, dict) else [])
        for icon_path in icon_paths:
            if not icon_path:
                fail("Manifest has an empty icon path")
            normalized = PurePosixPath("extension", icon_path.removeprefix("./")).as_posix()
            if normalized not in names:
                fail(f"VSIX is missing manifest icon: {normalized}")

        binding_target, pair = TARGETS[target]
        engine_prefix = f"extension/engine/prebuilds/{binding_target}/"
        prebuild_files = {
            name for name in names
            if name.startswith("extension/engine/prebuilds/") and not name.endswith("/")
        }
        expected_pair = {engine_prefix + filename for filename in pair}
        if prebuild_files != expected_pair:
            fail(f"VSIX must contain exactly one native pair for {target}: {sorted(prebuild_files)}")
        for native_path in expected_pair:
            info = archive.getinfo(native_path)
            mode = info.external_attr >> 16
            if target != "win32-x64" and not mode & (stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH):
                fail(f"Native runtime file is not executable: {native_path}")

        engine_src = "extension/engine/src/"
        staged_modules = {
            name.removeprefix(engine_src)
            for name in names
            if name.startswith(engine_src) and name.endswith(".mjs")
        }
        check_engine_modules(staged_modules, "VSIX")

        backup_root = Path.home() / ".codex-backups"
        backup_root.mkdir(parents=True, exist_ok=True)
        temporary = Path(tempfile.mkdtemp(prefix="tlps-vsix-check-", dir=backup_root))
        archive.extractall(temporary)
        print(f"VSIX verification files preserved at {temporary}")

    # Native execution requires the matching OS and architecture.
    node_target = subprocess.check_output(
        ["node", "-p", "process.platform + '-' + process.arch"], text=True
    ).strip()
    if node_target != target:
        print(f"Native execution skipped for {target} on {node_target}")
        return

    engine = temporary / "extension" / "engine" / "src" / "index.mjs"
    worker = temporary / "extension" / "out" / "engine-worker.js"
    subprocess.run(
        [
            "node", "--input-type=module", "-e",
            ("if (Number(process.versions.node.split('.')[0]) < 24) "
            "throw new Error('Node.js 24 or newer is required'); "
            "const binding = await import(process.argv[1]); "
            "const document = binding.parse('const packaged = 1;'); document.close();"),
            engine.as_uri(),
        ],
        check=True,
    )
    subprocess.run(
        [
            "node", "-e", """
const { Worker } = require('node:worker_threads');
const worker = new Worker(process.argv[1]);
const timeout = setTimeout(() => { console.error('Packaged engine timed out'); process.exit(1); }, 15000);
worker.on('error', error => { console.error(error); process.exit(1); });
worker.on('exit', code => { if (code !== 0) { console.error('Worker exited', code); process.exit(1); } });
worker.on('message', message => {
  if (message.type === 'unavailable') { console.error(message.message); process.exit(1); }
  if (message.type === 'ready') {
    if (message.abiVersion !== '1.0') { console.error('Unexpected ABI'); process.exit(1); }
    worker.postMessage({ type: 'analyze', id: 1, text: 'const packaged = 1;', schemaSlice: '' });
  }
  if (message.type === 'result') {
    if (!message.snapshot.declarations.length || message.snapshot.diagnostics.length) {
      console.error('Packaged analysis failed', message); process.exit(1);
    }
    clearTimeout(timeout);
    worker.removeAllListeners('exit');
    void worker.terminate();
  }
});
""", str(worker),
        ],
        check=True,
    )


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        raise SystemExit(f"VSIX verification failed: {error}")
