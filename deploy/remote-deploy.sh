#!/usr/bin/env bash
# Runs on the server after GitHub Actions rsyncs changed app files into /opt/onvioo/app-build:
# ensures the cached runtime-base exists, wraps the delta files in seconds, runs migrations, restarts.
set -euo pipefail
cd "$(dirname "$0")"

SHA="${1:-latest}"
BUILD_TIME="${2:-}"

chmod +x ./*.sh

# Build the cached runtime-base ONCE from the existing onvioo-panel:latest image (keeps node + ffmpeg + /tools/node_modules)
export DOCKER_BUILDKIT=0
if ! docker image inspect onvioo-panel/runtime-base >/dev/null 2>&1; then
  if docker image inspect onvioo-panel:latest >/dev/null 2>&1; then
    printf 'FROM onvioo-panel:latest\nUSER root\nRUN rm -rf /app/* /app/.next && mkdir -p /app/uploads && chown app:app /app /app/uploads\n' \
      | docker build -q -t onvioo-panel/runtime-base -
  else
    echo "!! No base image on server yet; run a full image bootstrap once."
    exit 1
  fi
fi

# Tag current image as rollback backup before replacing latest
if docker image inspect onvioo-panel:latest >/dev/null 2>&1; then
  docker tag onvioo-panel:latest onvioo-panel:prev
fi

docker build -q \
  --build-arg "BUILD_SHA=$SHA" \
  --build-arg "BUILD_TIME=$BUILD_TIME" \
  -t "onvioo-panel:$SHA" \
  -t onvioo-panel:latest \
  -f /opt/onvioo/app-build/Dockerfile.prebuilt \
  /opt/onvioo/app-build

docker compose up -d --remove-orphans
# Keep latest, current sha, prev, and runtime-base; prune older tags
docker images onvioo-panel --format '{{.Tag}}' | grep -vE "^(latest|prev|$SHA)$" | xargs -r -I{} docker rmi "onvioo-panel:{}" || true
docker compose ps
