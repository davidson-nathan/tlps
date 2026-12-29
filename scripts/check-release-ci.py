"""Select a successful main push for this exact commit, or request local CI."""

import json
import os
import subprocess
import time

PLATFORMS = ("Linux x64", "Linux ARM64", "macOS x64", "macOS ARM64", "Windows x64")
REQUIRED = {"Code Quality & Core Tests", *("Platform Tests · " + label for label in PLATFORMS)}


def api(path):
    repo = os.environ["GITHUB_REPOSITORY"]
    return json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{repo}/actions/{path}"], timeout=60
    ))


def select(sha):
    # Allow a simultaneous branch push and tag push to arrive in either order.
    query = f"workflows/ci.yml/runs?event=push&branch=main&head_sha={sha}&per_page=1"
    for attempt in range(4):
        runs = api(query)["workflow_runs"]
        if runs:
            break
        if attempt < 3:
            time.sleep(10)
    if not runs:
        return "full", None

    run = runs[0]
    run_id = run["id"]
    print(f"Checking CI run {run_id} for {sha}", flush=True)
    deadline = time.monotonic() + 3000
    while run["status"] != "completed":
        if time.monotonic() >= deadline:
            raise SystemExit("CI still pending after 50 minutes. Retry after it completes.")
        time.sleep(20)
        run = api(f"runs/{run_id}")

    if (run["head_sha"], run["event"], run["head_branch"]) != (sha, "push", "main"):
        raise SystemExit("Unexpected CI run identity")
    if run["conclusion"] == "cancelled":
        return "full", None
    if run["conclusion"] != "success":
        raise SystemExit(f"CI run {run_id} ended with {run['conclusion']}")

    jobs = api(f"runs/{run_id}/jobs?per_page=100")["jobs"]
    passed = {job["name"].split(" / ")[0] for job in jobs if job["conclusion"] == "success"}
    if missing := REQUIRED - passed:
        print("Missing successful checks:", sorted(missing))
        return "full", None

    artifacts = api(f"runs/{run_id}/artifacts?per_page=100")["artifacts"]
    available = {item["name"] for item in artifacts if not item["expired"]}
    targets = ("linux-x64-gnu", "linux-arm64-gnu", "darwin-x64", "darwin-arm64", "win32-x64")
    required = {prefix + target for prefix in ("prebuilds-", "release-sdk-") for target in targets}
    if required - available:
        print("Rebuilding native artifacts:", sorted(required - available))
        return "native", None
    return "none", run_id


if __name__ == "__main__":
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    fallback, source = select(sha)
    print(f"CI fallback: {fallback}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"fallback={fallback}", file=output)
        print(f"source={source or os.environ['GITHUB_RUN_ID']}", file=output)
