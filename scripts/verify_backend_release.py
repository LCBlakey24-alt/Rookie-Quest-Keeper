"""Compare both production API entry points with the checked-out backend tree."""

import argparse
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
ORIGINS = ("https://rookie-quest-keeper-api.onrender.com", "https://rookiequestkeeper.com")


def backend_tree(revision):
    return subprocess.check_output(
        ["git", "rev-parse", "--verify", f"{revision}:backend"],
        cwd=ROOT, text=True, stderr=subprocess.DEVNULL,
    ).strip()


def read_status(url):
    request = Request(url, headers={"Cache-Control": "no-cache", "Accept": "application/json"})
    with urlopen(request, timeout=8) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError("unexpected status or redirect")
        data = json.loads(response.read(4096))
    if not isinstance(data, dict) or data.get("service") != "rook-backend":
        raise ValueError("unexpected service")
    return data


def check_origin(origin, expected):
    try:
        health = read_status(origin + "/api/health")
        revision = health.get("revision")
        if health.get("status") != "healthy":
            return "unhealthy"
        if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{12}", revision):
            return "invalid release revision"
        # Render watches backend/. A later frontend-only change can legitimately
        # have a different commit ID with the same backend files.
        if backend_tree(revision) != expected:
            return f"backend differs at {revision}"
        ready = read_status(origin + "/api/ready")
        if ready.get("status") != "ready" or ready.get("database") != "available":
            return "database not ready"
    except subprocess.CalledProcessError:
        return "unknown revision (use a full checkout)"
    except (OSError, ValueError):
        return "status endpoint unavailable or invalid"
    return None


def verify(wait_seconds):
    expected = backend_tree("HEAD")
    deadline = time.monotonic() + wait_seconds
    while True:
        failures = []
        for origin in ORIGINS:
            error = check_origin(origin, expected)
            if error:
                failures.append(f"{origin} - {error}")
        if not failures:
            print("Both API endpoints are ready and match the checked-out backend.")
            return 0
        print(*failures, sep="\n", flush=True)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            print("Check the Render deploy history and main branch before intervening. See #888.")
            return 1
        time.sleep(min(30, remaining))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wait-seconds", type=int, default=0, help="Allow time for a rolling release")
    raise SystemExit(verify(parser.parse_args().wait_seconds))
