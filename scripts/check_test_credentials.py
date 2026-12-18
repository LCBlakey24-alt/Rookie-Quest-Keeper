#!/usr/bin/env python3
"""Guard the public source tree against committed reusable test credentials.

This is a focused CI guard, not a historical Git secret scan or a substitute
for rotating any previously exposed credential. Never print secret values.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Every tracked text file is scanned, not only the test folders: a reusable
# login can just as easily sit in a script, a doc or a config file.
TEXT_SUFFIXES = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".md", ".txt",
    ".json", ".yml", ".yaml", ".toml", ".cfg", ".ini", ".sh", ".env",
    ".css", ".html", ".htm", ".svg", ".xml",
}
# The guard's own regression tests hold synthetic violations on purpose.
SELF_TEST = ROOT / "scripts" / "test_check_test_credentials.py"
# A Jest unit test that mocks the API client cannot log in anywhere, so a
# fake email/password typed into a form there is not a reusable credential.
MOCKED_API = re.compile(r"""jest\.mock\(\s*['"]@/lib/apiClient['"]""")

EMAIL_ASSIGNMENT = re.compile(
    r"""(?ix)(?:\b[A-Z0-9_]*EMAIL\b\s*=\s*|\bemail\s*:\s*)["'][^"'\n]+@[^"'\n]+["']"""
)
PASSWORD_ASSIGNMENT = re.compile(
    r"""(?ix)(?:\b[A-Z0-9_]*PASSWORD\b\s*=\s*|\bpassword\s*:\s*)["'][^"'\n]{4,}["']"""
)
# Narrower form for a password paired with RQK_E2E_EMAIL. Lowercase local
# `password = ...` values are allowed for newly registered disposable users;
# shared TEST/ADMIN constants and JS login object properties are not.
RUNTIME_PASSWORD_ASSIGNMENT = re.compile(
    r"""(?ix)(?:\b(?:TEST|ADMIN|E2E|RQK_E2E)_PASSWORD\b\s*=\s*|\bpassword\s*:\s*)["'][^"'\n]{4,}["']"""
)
LOGIN_MARKERS = ("/auth/login", "login-email", "login-password", "login-btn")
# Public mailbox addresses are not appropriate reusable test identities.
# Google account fixtures with fake addresses are tested separately.
PERSONAL_MAILBOX = re.compile(
    r"\b[A-Z0-9._%+-]+@(?:outlook\.com|hotmail\.com|live\.com|icloud\.com|proton\.me)\b",
    re.IGNORECASE,
)
# E2E secrets must never have a nonempty checked-in fallback.
E2E_JS_DEFAULT = re.compile(
    r"""process\.env\.RQK_E2E_(?:EMAIL|PASSWORD)\s*(?:\|\||\?\?)\s*(['"])([^'"]+)\1"""
)
E2E_PY_DEFAULT = re.compile(
    r"""(?:os\.environ\.get|os\.getenv)\(\s*['"]RQK_E2E_(?:EMAIL|PASSWORD)['"]\s*,\s*(['"])([^'"]+)\1"""
)
RUNTIME_E2E_EMAIL = re.compile(
    r"""(?:process\.env\.RQK_E2E_EMAIL|(?:os\.environ\.get|os\.getenv)\(\s*['"]RQK_E2E_EMAIL['"])"""
)
RESEND_SECRET = re.compile(r"\bre_[A-Za-z0-9]{20,}\b")


def scan_text(content: str) -> list[str]:
    """Return violation categories only: never include credentials in output."""
    findings: list[str] = []
    if any(marker in content for marker in LOGIN_MARKERS):
        if EMAIL_ASSIGNMENT.search(content) and PASSWORD_ASSIGNMENT.search(content):
            findings.append("literal login email/password pair")
    if PERSONAL_MAILBOX.search(content):
        findings.append("personal mailbox address in test source")
    if E2E_JS_DEFAULT.search(content) or E2E_PY_DEFAULT.search(content):
        findings.append("nonempty E2E credential fallback")
    # A protected email plus a source literal password is still a reusable
    # credential pair. This mixed pattern evaded the original literal-pair
    # check because only half of the pair was written directly in the file.
    if RUNTIME_E2E_EMAIL.search(content) and RUNTIME_PASSWORD_ASSIGNMENT.search(content):
        findings.append("runtime E2E email paired with source password")
    if RESEND_SECRET.search(content):
        findings.append("possible Resend secret")
    return findings


def files_to_check():
    listed = subprocess.run(
        ["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True,
    ).stdout.decode("utf-8", "ignore").split("\0")
    for name in listed:
        path = ROOT / name
        if not name or path == SELF_TEST or not path.is_file():
            continue
        if path.suffix.lower() in TEXT_SUFFIXES or path.name.startswith(".env"):
            yield path


def main() -> int:
    violations: list[tuple[str, str]] = []
    for path in files_to_check():
        content = path.read_text(encoding="utf-8", errors="ignore")
        findings = scan_text(content)
        if MOCKED_API.search(content):
            findings = [f for f in findings if f != "literal login email/password pair"]
        for finding in findings:
            violations.append((str(path.relative_to(ROOT)), finding))

    if violations:
        print("Test-credential safety check failed (values are never printed):")
        for path, finding in sorted(set(violations)):
            print(f" - {path}: {finding}")
        print("Use protected RQK_E2E_EMAIL/RQK_E2E_PASSWORD or disposable test accounts.")
        return 1

    print("Test-credential safety check passed (current source only).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
