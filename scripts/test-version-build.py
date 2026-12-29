"""Exercise version information in built TLPS CLI binaries."""
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def main():
    with tempfile.TemporaryDirectory() as directory:
        binary = Path(directory) / "tlps"
        for version in ("v9.8.7", "v9.8.7-dev.7"):
            subprocess.run(["go", "build", "-ldflags", f"-X main.buildVersion={version}",
                            "-o", str(binary), "./cmd/tlps"], cwd=ROOT, check=True)
            output = subprocess.check_output([str(binary), "--version"], text=True).splitlines()
            if not output or output[0] != f"tlps {version}":
                raise SystemExit(f"Unexpected CLI version: {output}")
            if not any(line.startswith("TLPS specification v") for line in output):
                raise SystemExit("Missing specification version")
            if not any(line.startswith("TLPS Go API revision ") for line in output):
                raise SystemExit("Missing Go API revision")
    print("TLPS version build checks passed")

if __name__ == "__main__":
    main()
