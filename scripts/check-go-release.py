"""Check the canonical Go module from an isolated consumer.

With --version and --commit, verify the freshly published Go module tag instead.
"""
import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE = "github.com/davidson-nathan/tlps/go"
CONSUMER = r'''package main

import tlps "github.com/davidson-nathan/tlps/go"

type Config struct {
    Allow []string `tlps:"allow"`
    Dependencies map[string]string `tlps:"dependencies"`
}

func main() {
    source := Config{Allow: []string{}, Dependencies: map[string]string{}}
    data, err := tlps.MarshalDefault("config", source)
    if err != nil { panic(err) }
    var decoded Config
    if err := tlps.UnmarshalDefault(data, &decoded); err != nil { panic(err) }
    if decoded.Allow == nil || decoded.Dependencies == nil {
        panic("empty collections lost their types")
    }
}
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version")
    parser.add_argument("--commit")
    args = parser.parse_args()
    if bool(args.version) != bool(args.commit):
        parser.error("--version and --commit must be provided together")
    if args.version and not re.fullmatch(r"v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?", args.version):
        parser.error("invalid version")
    if args.commit and not re.fullmatch(r"[0-9a-f]{40}", args.commit):
        parser.error("expected a full commit SHA")

    go = os.environ.get("GO", "go")
    with tempfile.TemporaryDirectory(prefix="tlps-go-release-") as directory:
        work = Path(directory)
        env = os.environ.copy()
        env.update(GOWORK="off", GOFLAGS="", GOTOOLCHAIN="local")
        env["GOPROXY"] = "direct" if args.version else "off"
        if not args.version:
            env["GOSUMDB"] = "off"
        # Avoid reusing a previously downloaded module for the release check.
        env["GOMODCACHE"] = str(work / "modcache")

        def run(*command, **kwargs):
            result = subprocess.run([go, *command], cwd=work, env=env, check=False, **kwargs)
            if result.returncode and result.stdout:
                print(result.stdout, flush=True)
            result.check_returncode()
            return result

        version = args.version or "v0.0.0"
        if args.version:
            result = run("mod", "download", "-json", f"{MODULE}@{version}",
                         stdout=subprocess.PIPE, text=True)
            origin = json.loads(result.stdout).get("Origin", {})
            if origin.get("Hash") != args.commit or origin.get("Ref") != f"refs/tags/go/{version}":
                raise SystemExit(f"Go module origin does not match release commit: {origin}")
        run("mod", "init", "example.com/tlps-release-check")
        run("mod", "edit", f"-require={MODULE}@{version}")
        if not args.version:
            run("mod", "edit", f"-replace={MODULE}={ROOT / 'go'}")
        (work / "main.go").write_text(CONSUMER, encoding="utf-8")
        run("run", "-mod=mod", ".")
    print("Go release consumer check passed")


if __name__ == "__main__":
    main()
