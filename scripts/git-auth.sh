#!/usr/bin/env bash
# Shared helper for authenticated git clone/push against either repo this
# project touches (this repo's own origin, or the demo repo
# pipeline/workspace.py clones via LOOPCORE_REPO_URL) using the classic PAT
# in agentcore/.env.local (gitignored, never committed).
#
# Why this exists as its own file instead of an inline one-liner: repeating
# the same "source .env.local, build a base64 auth header, pass it as
# GIT_CONFIG_* env vars" incantation inline, in every command, is both
# error-prone to retype correctly and looks like credential obfuscation to
# an automated reviewer even when it isn't — a single, reviewable script
# that never echoes the token is clearer for both a human and a sandboxed
# agent to reason about. Never inline this pattern again; source this file
# instead.
#
# Usage:
#   source scripts/git-auth.sh   # sets GIT_CONFIG_* env vars in the current shell
#   git push origin main
#   git clone "$LOOPCORE_REPO_URL" /some/dir
#
# Must be sourced (not executed) from the project root, so the exported
# vars land in the calling shell. Never cat/echo .env.local or the token
# itself — only this script should ever read it.

set -a
# shellcheck disable=SC1091
source "$(dirname "${BASH_SOURCE[0]}")/../agentcore/.env.local"
set +a

if [ -z "$GITHUB_TOKEN" ]; then
  echo "git-auth.sh: GITHUB_TOKEN not found in agentcore/.env.local" >&2
  return 1 2>/dev/null || exit 1
fi

export GIT_CONFIG_COUNT=1
export GIT_CONFIG_KEY_0=http.extraHeader
export GIT_CONFIG_VALUE_0="Authorization: Basic $(printf '%s:%s' "${GITHUB_USERNAME:-oauth2}" "$GITHUB_TOKEN" | base64 -w0)"

# Fail fast with a clear message instead of git's cryptic "could not read
# Username for 'https://github.com': No such device or address" — that
# error fires whenever the token is dead (expired/revoked), not just when
# auth is missing, and cost real time to diagnose the first time around.
_gh_check=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: token $GITHUB_TOKEN" https://api.github.com/user)
if [ "$_gh_check" != "200" ]; then
  echo "git-auth.sh: GITHUB_TOKEN is rejected by GitHub (HTTP $_gh_check) — it's expired or revoked. Get a fresh PAT and update agentcore/.env.local." >&2
  unset _gh_check
  return 1 2>/dev/null || exit 1
fi
unset _gh_check
