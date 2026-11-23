#!/usr/bin/env bash
# Stops the research assistant and SearXNG. Ollama is left running.
# Usage: npm run down   or: scripts/down.sh
set -euo pipefail

cd "$(dirname "$0")/.."

say() { echo "[down] $*"; }

if docker compose version >/dev/null 2>&1; then
  say "Stopping the containers"
  docker compose down

  # A SearXNG container left behind by "npm start" when it was killed. Its name ends in the port of the application, so
  # one whose application still runs is left alone.
  for name in $(docker ps -a --format '{{.Names}}' --filter "name=^research-assistant-searxng-" || true); do
    port="${name##*-}"
    if ! curl -fsS --max-time 2 "http://127.0.0.1:$port/health" >/dev/null 2>&1; then
      say "Removing $name, left behind by npm start"
      docker rm -f "$name" >/dev/null
    fi
  done
else
  say "Docker Compose isn't available, so there is nothing to stop."
fi
say "Stopped. Ollama, if it runs, was left alone."
