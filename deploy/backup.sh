#!/usr/bin/env bash
# Nightly source + private runtime backup.
# Optional:
#   BACKUP_SSH_TARGET=user@host:/secure/path   (rsync over SSH)
#   BACKUP_REMOTE=remote:path                  (rclone)
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/portfolio-studio}"
BACKUP_DIR="${BACKUP_DIR:-/root/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
cd "$APP_DIR"

exec 9>"$BACKUP_DIR/.backup.lock"
flock -n 9 || { echo "Backup already running."; exit 0; }

git bundle create "$BACKUP_DIR/portfolio-studio-$STAMP.bundle" --all

tar \
  --exclude='./data' --exclude='./.env' --exclude='./node_modules' \
  --exclude='./dist' --exclude='./dist-server' --exclude='./.cache' \
  --exclude='./.config' --exclude='./.local' --exclude='./.npm' \
  --exclude='./mcp/jobspy/.venv' --exclude='./mcp/jobspy/node_modules' \
  --exclude='./mcp/naukri/.venv' --exclude='./mcp/naukri/naukri' \
  --exclude='./mcp/brightdata/.venv' \
  -czf "$BACKUP_DIR/portfolio-studio-src-$STAMP.tar.gz" .

tar -czf "$BACKUP_DIR/portfolio-studio-private-$STAMP.tar.gz" data .env

chmod 600 \
  "$BACKUP_DIR/portfolio-studio-$STAMP.bundle" \
  "$BACKUP_DIR/portfolio-studio-src-$STAMP.tar.gz" \
  "$BACKUP_DIR/portfolio-studio-private-$STAMP.tar.gz"

if [[ -n "${BACKUP_REMOTE:-}" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy "$BACKUP_DIR/portfolio-studio-$STAMP.bundle" "$BACKUP_REMOTE/"
    rclone copy "$BACKUP_DIR/portfolio-studio-src-$STAMP.tar.gz" "$BACKUP_REMOTE/"
    rclone copy "$BACKUP_DIR/portfolio-studio-private-$STAMP.tar.gz" "$BACKUP_REMOTE/"
  else
    echo "BACKUP_REMOTE is set but rclone is not installed." >&2
  fi
fi

if [[ -n "${BACKUP_SSH_TARGET:-}" ]]; then
  rsync -az --chmod=F600 \
    "$BACKUP_DIR/portfolio-studio-$STAMP.bundle" \
    "$BACKUP_DIR/portfolio-studio-src-$STAMP.tar.gz" \
    "$BACKUP_DIR/portfolio-studio-private-$STAMP.tar.gz" \
    "$BACKUP_SSH_TARGET/"
fi

find "$BACKUP_DIR" -maxdepth 1 -type f -mtime "+$RETENTION_DAYS" -delete

echo "Backup complete: $BACKUP_DIR (stamp $STAMP)"
