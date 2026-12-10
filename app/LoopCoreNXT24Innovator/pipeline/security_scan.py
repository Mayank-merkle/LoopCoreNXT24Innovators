"""Deterministic static scan of the Build workspace, for the Review stage.

REV-R1 (Security Posture) asks for real SAST/secret-detection findings, not
an LLM's opinion of whether the code looks secure. This module gives
Review's input real findings to report against — code runs the scan, the
Review persona narrates and triages it, it never invents the findings
themselves. Deliberately dependency-free (no bandit/pip-audit) so it works
in any environment without an extra install.
"""

import re
from pathlib import Path

_SKIP_DIRS = {".git", "__pycache__", "node_modules", ".venv"}
_MAX_FILE_BYTES = 1_000_000

_SECRET_PATTERNS = [
    ("critical", "aws_access_key", re.compile(r"AKIA[0-9A-Z]{16}")),
    ("critical", "private_key_block", re.compile(r"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----")),
    ("high", "hardcoded_password", re.compile(r"(?i)\b(password|passwd|pwd)\s*=\s*['\"][^'\"]{4,}['\"]")),
    ("high", "hardcoded_api_key", re.compile(r"(?i)\b(api[_-]?key|secret[_-]?key)\s*=\s*['\"][^'\"]{8,}['\"]")),
]

_DANGEROUS_CODE_PATTERNS = [
    ("high", "eval_call", re.compile(r"\beval\s*\(")),
    ("high", "exec_call", re.compile(r"\bexec\s*\(")),
    ("high", "shell_true", re.compile(r"shell\s*=\s*True")),
    ("medium", "os_system", re.compile(r"\bos\.system\s*\(")),
    ("medium", "pickle_loads", re.compile(r"\bpickle\.loads?\s*\(")),
    ("medium", "sql_string_format", re.compile(r"(?i)(execute|query)\s*\(\s*f?['\"].*%s.*['\"]\s*%")),
]

_ALL_PATTERNS = _SECRET_PATTERNS + _DANGEROUS_CODE_PATTERNS


def scan_workspace(workspace_dir: str | Path) -> list[dict]:
    """Walk the workspace's text files and return a flat list of findings.

    Each finding: {severity, rule, file, line, excerpt}. severity is one of
    critical/high/medium — matches the Rubrics.pdf scale so a blocking
    check (REV-R1.1: "any open critical or high finding blocks the
    change") can be computed by comparing against this directly.
    """
    root = Path(workspace_dir)
    findings = []
    if not root.exists():
        return findings

    for path in root.rglob("*"):
        if not path.is_file() or path.stat().st_size > _MAX_FILE_BYTES:
            continue
        if any(part in _SKIP_DIRS for part in path.parts):
            continue
        try:
            text = path.read_text(errors="ignore")
        except OSError:
            continue

        for line_no, line in enumerate(text.splitlines(), start=1):
            for severity, rule, pattern in _ALL_PATTERNS:
                if pattern.search(line):
                    findings.append({
                        "severity": severity,
                        "rule": rule,
                        "file": str(path.relative_to(root)),
                        "line": line_no,
                        "excerpt": line.strip()[:200],
                    })
    return findings


def has_blocking_finding(findings: list[dict]) -> bool:
    """REV-R1.1: any open critical or high finding blocks the change."""
    return any(f["severity"] in ("critical", "high") for f in findings)
