#!/usr/bin/env bash
# Push the current main branch without the broken VS Code credential socket.
# Usage:
#   bash deploy/push-github.sh
#   GITHUB_TOKEN=ghp_xxx bash deploy/push-github.sh
set -euo pipefail

cd "$(dirname "$0")/.."

# VS Code Remote leaves these behind after its credential socket dies.
unset GIT_ASKPASS VSCODE_GIT_ASKPASS_NODE VSCODE_GIT_ASKPASS_MAIN
unset VSCODE_GIT_ASKPASS_EXTRA_ARGS VSCODE_GIT_IPC_HANDLE

REMOTE=$(git remote get-url origin)

# SSH remote: the deploy key must already be added to GitHub.
if [[ "$REMOTE" != https://github.com/* ]]; then
  GIT_TERMINAL_PROMPT=0 git push origin HEAD:main
  echo "Pushed to GitHub over SSH."
  exit 0
fi

TOKEN="${GITHUB_TOKEN:-}"
if [[ -z "$TOKEN" ]]; then
  read -rsp "GitHub token with repo write access: " TOKEN
  echo
fi

if [[ -z "$TOKEN" ]]; then
  echo "No token supplied." >&2
  exit 1
fi

# Do not store the token in git config, shell history or the remote URL.
AUTH_URL=$(printf '%s' "$REMOTE" | sed "s#https://#https://x-access-token:${TOKEN}@#")
GIT_TERMINAL_PROMPT=0 git -c credential.helper= push "$AUTH_URL" HEAD:main
unset TOKEN AUTH_URL

echo "Pushed to GitHub."
