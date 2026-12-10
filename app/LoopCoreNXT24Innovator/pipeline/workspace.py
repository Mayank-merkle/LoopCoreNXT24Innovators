"""Per-feature git workspace for the Build/Test stages.

AgentCore's CodeZip runtime ships a read-only working directory (see
skills/fetcher.py), so each feature's working tree lives under a writable
temp root instead. The workspace is a real git repo: the Build stage's
file/editor tools write into it and the orchestrator commits, so Test runs
against actual code and a self-healing loop has real history to roll back.

Committing is done here (deterministic code), not left to the LLM, so every
Build attempt is guaranteed to produce an inspectable commit regardless of
what the model remembers to do.

A feature's workspace clones from, in order: (1) a per-feature repo set via
the 'set_repo_url' action (stored as the 'project_config' pseudo-stage —
this is what RelayCode's Project Settings "GitHub repository" field writes
to), (2) the single global LOOPCORE_REPO_URL env var (the original POC
default, one repo for every feature), or (3) a brand-new empty scratch repo
if neither is set. POC-interim: auth is a classic PAT read straight from
GITHUB_TOKEN/GITHUB_USERNAME env vars (agentcore/.env.local, gitignored) —
this means a user-supplied private repo the shared PAT can't access will
fail to clone; only public repos or repos the shared PAT already has access
to work today. Before any real multi-tenant use, replace this with an
AgentCore Identity Token Vault credential, the same way skills/fetcher.py's
_resolve_credential_arn already does for skill repos, so the raw token
never sits in a plaintext env var.
"""

import base64
import os
import re
import subprocess
import tempfile
from pathlib import Path

from pipeline import store as pipeline_store

_WORKSPACE_ROOT = Path(tempfile.gettempdir()) / "loopcore-workspaces"
_GIT_TIMEOUT = 30
_CLONE_TIMEOUT = 60
_SAFE_ID = re.compile(r"[^a-zA-Z0-9_-]")


def _run_git(repo_dir: Path, *args: str, env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *args],
        cwd=str(repo_dir),
        capture_output=True,
        text=True,
        timeout=_GIT_TIMEOUT,
        env=env,
    )


def _resolve_repo_url(feature_id: str) -> str | None:
    """Per-feature repo (set via 'set_repo_url') wins over the global env var."""
    config = pipeline_store.latest_version(feature_id, "project_config")
    if config:
        repo_url = config.get("artifact", {}).get("repo_url")
        if repo_url:
            return repo_url
    return os.environ.get("LOOPCORE_REPO_URL")


def _auth_env() -> dict | None:
    """Build GIT_CONFIG_* env vars for HTTP Basic auth from a plain PAT env var.

    Uses env vars (not -c args) so the token never shows up in `ps`/
    /proc/*/cmdline, and so auth propagates to git sub-processes. Same
    approach as skills/fetcher.py's _build_git_auth_env, minus the Identity
    Token Vault lookup — see this module's docstring for why that's a
    POC-only shortcut.
    """
    token = os.environ.get("GITHUB_TOKEN")
    if not token:
        return None
    user = os.environ.get("GITHUB_USERNAME", "oauth2")
    encoded = base64.b64encode(f"{user}:{token}".encode()).decode()
    return {
        **os.environ,
        "GIT_CONFIG_COUNT": "1",
        "GIT_CONFIG_KEY_0": "http.extraHeader",
        "GIT_CONFIG_VALUE_0": f"Authorization: Basic {encoded}",
    }


def _branch_name(feature_id: str) -> str:
    return f"feature/{_SAFE_ID.sub('-', feature_id)}"


def _clone(repo_dir: Path, repo_url: str, feature_id: str) -> None:
    git_env = _auth_env()
    result = subprocess.run(
        ["git", "clone", repo_url, str(repo_dir)],
        capture_output=True,
        text=True,
        timeout=_CLONE_TIMEOUT,
        env=git_env,
    )
    if result.returncode != 0:
        # Never let a cloned-looking-but-broken dir linger — the next call
        # would see a .git dir and skip cloning again, masking the failure.
        import shutil

        shutil.rmtree(repo_dir, ignore_errors=True)
        raise RuntimeError(f"Failed to clone workspace repo '{repo_url}': {result.stderr.strip()}")
    _run_git(repo_dir, "config", "user.email", "loopcore@agent.local")
    _run_git(repo_dir, "config", "user.name", "LoopCore Build Agent")

    # All pipeline work happens on a per-feature branch, never on the repo's
    # default branch — this is what makes it safe to commit+push directly as
    # the real durability mechanism (see commit_all/rollback_to) instead of
    # snapshotting state elsewhere: a container restart just re-clones and
    # re-checks-out this branch from the remote, picking up every commit any
    # prior container already pushed.
    branch = _branch_name(feature_id)
    remote_branch = _run_git(
        repo_dir, "ls-remote", "--heads", "origin", branch, env=git_env
    )
    if remote_branch.stdout.strip():
        _run_git(repo_dir, "checkout", "-B", branch, f"origin/{branch}", env=git_env)
    else:
        _run_git(repo_dir, "checkout", "-b", branch, env=git_env)


def _push(repo_dir: Path, feature_id: str, *, force: bool = False) -> None:
    """Push the feature branch so the remote always reflects the latest commit.

    No-ops silently if no remote is configured for this feature (neither a
    per-feature repo_url nor the global LOOPCORE_REPO_URL) — that's the
    local-scratch fallback where there's nothing to push to.
    """
    if not _resolve_repo_url(feature_id):
        return
    git_env = _auth_env()
    branch = _branch_name(feature_id)
    args = ["push", "-u", "origin", f"HEAD:{branch}"]
    if force:
        args.insert(1, "--force")
    result = subprocess.run(
        ["git", *args],
        cwd=str(repo_dir),
        capture_output=True,
        text=True,
        timeout=_GIT_TIMEOUT,
        env=git_env,
    )
    if result.returncode != 0:
        raise RuntimeError(f"Failed to push workspace branch '{branch}': {result.stderr.strip()}")


def get_workspace(feature_id: str) -> Path:
    """Return the git working tree for a feature, creating/cloning it if new.

    Re-clones (or re-initializes) if the temp dir is missing, e.g. after a
    container swap — the workspace is scratch space, not the system of
    record; the real repo on GitHub is.
    """
    safe_id = _SAFE_ID.sub("_", feature_id)
    repo_dir = _WORKSPACE_ROOT / safe_id
    if (repo_dir / ".git").exists():
        return repo_dir

    repo_url = _resolve_repo_url(feature_id)
    if repo_url:
        _clone(repo_dir, repo_url, feature_id)
        return repo_dir

    # No repo configured — fall back to the old empty-scratch-repo behavior
    # so this still works in environments with no workspace repo wired up.
    repo_dir.mkdir(parents=True, exist_ok=True)
    _run_git(repo_dir, "init", "-q")
    _run_git(repo_dir, "config", "user.email", "loopcore@agent.local")
    _run_git(repo_dir, "config", "user.name", "LoopCore Build Agent")
    (repo_dir / ".gitkeep").write_text("")
    _run_git(repo_dir, "add", "-A")
    _run_git(repo_dir, "commit", "-q", "-m", "chore: initialize workspace")
    return repo_dir


def commit_all(feature_id: str, message: str) -> str | None:
    """Stage and commit everything in the workspace.

    Returns the new commit SHA, or None if the Build stage's tool calls
    left nothing changed (e.g. it only read files, or failed silently).
    """
    repo_dir = get_workspace(feature_id)
    _run_git(repo_dir, "add", "-A")
    status = _run_git(repo_dir, "status", "--porcelain")
    if not status.stdout.strip():
        return None
    _run_git(repo_dir, "commit", "-q", "-m", message)
    # Push immediately — this (not the local /tmp clone) is the durable copy.
    # A later call in a fresh container re-clones from the remote and finds
    # this commit, even if the idle gap between calls outlived /tmp.
    _push(repo_dir, feature_id)
    return current_commit(feature_id)


def current_commit(feature_id: str) -> str:
    repo_dir = get_workspace(feature_id)
    return _run_git(repo_dir, "rev-parse", "HEAD").stdout.strip()


def rollback_to(feature_id: str, sha: str) -> None:
    """Hard-reset the workspace to a prior commit.

    Used when a patch regresses a previously-passing test — the brief's
    "deterministic Git rollback" requirement. Deliberately a plain function
    the orchestrator calls, not a tool the LLM invokes, so a regression
    rollback can never be skipped or narrated instead of actually happening.
    """
    repo_dir = get_workspace(feature_id)
    _run_git(repo_dir, "reset", "--hard", sha)
    # Force-push so the remote (the durable copy) reflects the rollback too —
    # otherwise the next fresh-container clone would resurrect the rolled-
    # back commits.
    _push(repo_dir, feature_id, force=True)
