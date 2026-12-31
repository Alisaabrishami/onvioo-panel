#!/usr/bin/env bash
# Runs on the server after GitHub Actions rsyncs changed app files into /opt/onvioo/app-build:
# snapshots the release atomically (hardlinks, zero extra disk), runs DB migrations, and restarts app
# using the existing onvioo-panel:latest runtime image — ZERO docker build on the server!
set -euo pipefail
cd "$(dirname "$0")"

SHA="${1:-latest}"
BUILD_TIME="${2:-}"
SHORT_SHA="${SHA:0:7}"

chmod +x ./*.sh

if ! docker image inspect onvioo-panel:latest >/dev/null 2>&1; then
  echo "!! Base runtime image onvioo-panel:latest is missing on this server."
  exit 1
fi

echo "==> Snapshotting release $SHORT_SHA"
mkdir -p /opt/onvioo/releases
REL_NAME="${SHORT_SHA}-$(date -u +%Y%m%d%H%M%S)"
REL_DIR="/opt/onvioo/releases/$REL_NAME"
cp -al /opt/onvioo/app-build "$REL_DIR"
chmod a+rx /opt/onvioo/releases "$REL_DIR" 2>/dev/null || true

# Save previous symlink target for automatic rollback if migrations fail
PREV_TARGET=""
if [ -L /opt/onvioo/current ]; then
  PREV_TARGET=$(readlink /opt/onvioo/current)
fi

ln -sfn "releases/$REL_NAME" /opt/onvioo/current.tmp
mv -Tf /opt/onvioo/current.tmp /opt/onvioo/current

printf 'NEXT_PUBLIC_BUILD_SHA=%s\nNEXT_PUBLIC_BUILD_TIME=%s\n' "$SHA" "$BUILD_TIME" > /opt/onvioo/.build.env

echo "==> Ensuring database is running"
docker compose up -d db

echo "==> Running database migrations"
if ! docker compose run --rm migrate; then
  echo "!! Migration failed; rolling back current symlink"
  if [ -n "$PREV_TARGET" ]; then
    ln -sfn "$PREV_TARGET" /opt/onvioo/current.tmp
    mv -Tf /opt/onvioo/current.tmp /opt/onvioo/current
  fi
  exit 1
fi

echo "==> Ensuring uploads volume ownership"
docker compose run --rm --no-deps --user root --entrypoint sh app -c \
  '[ "$(stat -c %U /app/uploads)" = "app" ] || chown -R app:app /app/uploads'

echo "==> Restarting app container with release $REL_NAME"
docker compose up -d --no-deps --force-recreate --remove-orphans app

echo "==> Ensuring caddy is running"
docker compose up -d --no-deps caddy

# Keep the 3 most recent releases on disk for quick rollback
ls -1dt /opt/onvioo/releases/* 2>/dev/null | tail -n +4 | xargs -r rm -rf

docker compose ps
