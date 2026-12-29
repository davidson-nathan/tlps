"""Require successful main-branch CI for the exact release commit."""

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
        raise SystemExit(f"No main push CI for {sha}. Run CI on main before retrying.")

    run = runs[0]
    run_id = run["id"]
    url = run["html_url"]
    print(f"Checking {url} for {sha}", flush=True)
    deadline = time.monotonic() + 180 * 60
    while run["status"] != "completed":
        if time.monotonic() >= deadline:
            raise SystemExit(f"{url} still pending after 3 hours. Retry after it completes.")
        time.sleep(60)
        run = api(f"runs/{run_id}")

    if (run["head_sha"], run["event"], run["head_branch"]) != (sha, "push", "main"):
        raise SystemExit("Unexpected CI run identity")
    if run["conclusion"] != "success":
        raise SystemExit(f"{url} ended with {run['conclusion']}. Rerun CI before retrying.")

    jobs = api(f"runs/{run_id}/jobs?per_page=100")["jobs"]
    passed = {job["name"] for job in jobs if job["conclusion"] == "success"}
    if missing := REQUIRED - passed:
        raise SystemExit(f"{url} missing successful checks {sorted(missing)}. Rerun CI.")

    artifacts = api(f"runs/{run_id}/artifacts?per_page=100")["artifacts"]
    available = {item["name"] for item in artifacts if not item["expired"]}
    targets = ("linux-x64-gnu", "linux-arm64-gnu", "darwin-x64", "darwin-arm64", "win32-x64")
    required = {prefix + target for prefix in ("prebuilds-", "release-sdk-") for target in targets}
    if missing := required - available:
        raise SystemExit(f"{url} missing or expired artifacts {sorted(missing)}. Rerun all CI jobs.")
    return run_id


if __name__ == "__main__":
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    source = select(sha)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"source={source}", file=output)
