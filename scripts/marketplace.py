"""Verify native packages and confirm each upload through the public Marketplace."""

import gzip
import io
import json
import re
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from xml.etree import ElementTree

TARGETS = ("linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64")
ROOT = Path(__file__).resolve().parents[1]
GALLERY = "https://marketplace.visualstudio.com/_apis/public/gallery"
DELAYS = (3, 6, 12, 24, 45, 60, 60, 60, 60, 60, 60, 60)


def check_binary(data, target):
    os_name, arch = target.split("-")
    if os_name == "linux":
        valid = data[:6] == b"\x7fELF\x02\x01" and data[18:20] == (
            b"\x3e\0" if arch == "x64" else b"\xb7\0"
        )
    elif os_name == "darwin":
        cpu = 0x01000007 if arch == "x64" else 0x0100000C
        valid = data[:8] == struct.pack("<II", 0xFEEDFACF, cpu)
    else:
        offset = int.from_bytes(data[60:64], "little")
        valid = data[:2] == b"MZ" and data[offset : offset + 6] == b"PE\0\0\x64\x86"
    if not valid:
        raise ValueError(f"Wrong native binary for {target}")


def verify(package, name, version, target):
    with zipfile.ZipFile(package) as archive:
        identity = ElementTree.fromstring(archive.read("extension.vsixmanifest")).find(
            ".//{*}Identity"
        )
        manifest = json.loads(archive.read("extension/package.json"))
        if identity is None or [
            identity.get(k) for k in ("Publisher", "Id", "Version", "TargetPlatform")
        ] != ["nathansan", name, version, target]:
            raise ValueError(f"Wrong VSIX identity for {target}")
        if [manifest.get(k) for k in ("publisher", "name", "version")] != [
            "nathansan",
            name,
            version,
        ]:
            raise ValueError(f"Wrong package.json for {target}")
        if name == "cfx":
            paths = ["extension/bin/cfx" + (".exe" if target == "win32-x64" else "")]
        else:
            binding = target + ("-gnu" if target.startswith("linux") else "")
            library = {
                "linux": "libtlps_c.so.1",
                "win32": "tlps_c.dll",
                "darwin": "libtlps_c.1.dylib",
            }[target.split("-")[0]]
            paths = [
                f"extension/engine/prebuilds/{binding}/{f}"
                for f in ("tlps_napi.node", library)
            ]
        for path in paths:
            check_binary(archive.read(path), target)


def fetch(url, body=None):
    headers = {"Cache-Control": "no-cache", "User-Agent": "VSIX-release-verifier"}
    if body is not None:
        headers.update(
            {
                "Content-Type": "application/json",
                "Accept": "application/json;api-version=7.2-preview.1",
            }
        )
    request = urllib.request.Request(url, data=body, headers=headers)
    for delay in (2, 4, 8, None):
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                data = response.read()
                return gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data
        except urllib.error.HTTPError as error:
            if error.code not in (408, 429) and error.code < 500 or delay is None:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if delay is None:
                raise
        time.sleep(delay)


def available(name, version, target):
    body = {
        "filters": [{"criteria": [{"filterType": 7, "value": f"nathansan.{name}"}]}],
        "flags": 33,
    }
    result = json.loads(fetch(GALLERY + "/extensionquery", json.dumps(body).encode()))
    for ext in result["results"][0]["extensions"]:
        if (
            ext["extensionName"] != name
            or ext["publisher"]["publisherName"] != "nathansan"
        ):
            continue
        if any(
            v["version"] == version and v.get("targetPlatform") == target
            for v in ext["versions"]
        ):
            url = f"{GALLERY}/publishers/nathansan/vsextensions/{name}/{version}/vspackage?targetPlatform={target}"
            try:
                verify(io.BytesIO(fetch(url)), name, version, target)
            except urllib.error.HTTPError as error:
                if error.code == 404:
                    return False
                raise
            return True
    return False


def upload(path):
    command = [
        str(ROOT / "editors/vscode/node_modules/.bin/vsce"),
        "publish",
        "--oidc",
        "--packagePath",
        str(path),
    ]
    result = subprocess.run(
        command,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=180,
    )
    print(result.stdout, flush=True)
    if not result.returncode or "already exists" in result.stdout:
        return
    if not re.search(
        r"\b(408|429|5\d\d|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b", result.stdout
    ):
        raise RuntimeError(f"VSCE rejected {path}")
    raise ConnectionError("Transient VSCE failure")


def publish(name, version, packages):
    for target in TARGETS:
        print(f"Checking {name} {version} {target}", flush=True)
        for delay in (5, 15, None):
            if available(name, version, target):
                break
            try:
                upload(packages[target])
            except (ConnectionError, subprocess.TimeoutExpired):
                if delay is None:
                    raise
                time.sleep(delay)
                continue
            for pause in DELAYS:
                time.sleep(pause)
                if available(name, version, target):
                    break
            else:
                raise RuntimeError(
                    f"Marketplace did not make {name} {version} {target} available"
                )
            break
    missing = [t for t in TARGETS if not available(name, version, t)]
    if missing:
        raise RuntimeError(f"Unavailable after publication: {missing}")


if __name__ == "__main__":
    mode, project, release, directory = sys.argv[1:]
    if mode not in ("verify", "publish") or project not in ("tlps", "cfx"):
        raise SystemExit("Expected verify or publish and a known project")
    files = list(Path(directory).rglob("*.vsix"))
    packages = {}
    for platform in TARGETS:
        (path,) = [p for p in files if p.name == f"{project}-{release}-{platform}.vsix"]
        verify(path, project, release, platform)
        packages[platform] = path
    if len(files) != len(TARGETS):
        raise SystemExit("Unexpected extra VSIX packages")
    if mode == "publish":
        publish(project, release, packages)
