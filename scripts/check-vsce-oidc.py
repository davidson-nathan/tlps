"""Check the published VSCE package for the Marketplace OIDC API version."""

import json
import re
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    manifest = json.loads((ROOT / "editors/vscode/package.json").read_text())
    version = manifest["devDependencies"]["@vscode/vsce"]
    workflow = (ROOT / ".github/workflows/release.yml").read_text()
    publish = workflow.split("  publish-vscode:", 1)[1].split(
        "\n  release-summary:", 1
    )[0]
    client = (ROOT / "scripts/marketplace.py").read_text()
    if (
        "scripts/marketplace.py publish" not in publish
        or "node_modules/.bin/vsce" not in client
        or '"--oidc"' not in client
    ):
        raise SystemExit("Expected the locked Marketplace OIDC publisher")
    if "id-token: write" not in publish or "name: vscode-marketplace" not in publish:
        raise SystemExit(
            "Marketplace requires the trusted environment and id-token permission"
        )
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise SystemExit("Invalid VSCE version")
    with tempfile.TemporaryDirectory() as directory:
        subprocess.run(
            [
                "npm",
                "pack",
                f"@vscode/vsce@{version}",
                "--ignore-scripts",
                "--silent",
                "--prefer-offline",
                "--pack-destination",
                directory,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        package = next(Path(directory).glob("*.tgz"))
        with tarfile.open(package) as archive:
            source = archive.extractfile("package/out/oidc.js").read().decode()
    if not re.search(r"/_apis/gallery/token\?api-version=\d+\.\d+", source):
        raise SystemExit(f"VSCE {version} lacks the Marketplace token API version")
    if "FederatedToken" not in source:
        raise SystemExit(f"VSCE {version} lacks federated token exchange")
    print(f"VSCE {version} includes the Marketplace OIDC API version")


if __name__ == "__main__":
    main()
