#!/usr/bin/env bash
# Starts the research assistant and SearXNG in Docker, in the background, for everyone on the local network.
# Ollama is never started or stopped by this; it runs on this computer itself.
# Usage: npm run up [-- --openai | --ollama]   or: scripts/up.sh [--openai | --ollama]
set -euo pipefail

cd "$(dirname "$0")/.."

say() { echo "[up] $*"; }
fail() { echo "[up] $*" >&2; exit 1; }

# A setting from the environment, or else from .env.
setting() {
  local name="$1" default="${2:-}"
  if [ -n "${!name:-}" ]; then
    echo "${!name}"
    return
  fi
  if [ -f .env ]; then
    local line
    line="$(grep -E "^[[:space:]]*${name}[[:space:]]*=" .env | tail -n 1 || true)"
    if [ -n "$line" ]; then
      line="${line#*=}"
      line="${line%%#*}"
      line="$(echo "$line" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")"
      if [ -n "$line" ]; then
        echo "$line"
        return
      fi
    fi
  fi
  echo "$default"
}

for argument in "$@"; do
  case "$argument" in
    --openai) export LLM_PROVIDER=openai ;;
    --ollama) export LLM_PROVIDER=ollama ;;
    *) fail "Unknown option: $argument. Use --openai or --ollama." ;;
  esac
done

docker compose version >/dev/null 2>&1 \
  || fail "Docker Compose is needed. Install Docker from https://docs.docker.com/get-started/get-docker/"
docker info >/dev/null 2>&1 \
  || fail "Docker isn't running, or you may not use it. On Linux: sudo usermod -aG docker \$USER, then log in again."

if [ ! -f .env ]; then
  cp .env.example .env
  say "Made .env from .env.example. Fill in the keys you have there."
fi

PROVIDER="$(setting LLM_PROVIDER ollama | tr '[:upper:]' '[:lower:]')"
[ "$PROVIDER" = "openai" ] || PROVIDER=ollama
export LLM_PROVIDER="$PROVIDER"
PORT="$(setting PORT 3001)"

if [ "$PROVIDER" = "openai" ]; then
  BASE_URL="$(setting OPENAI_BASE_URL https://api.openai.com/v1)"
  # Without the path of one of its calls, if that was copied along, as the server does.
  BASE_URL="$(echo "$BASE_URL" | sed -E -e 's#/+$##' -e 's#/(chat/completions|completions|embeddings|models)$##' -e 's#/+$##')"
  if [ -z "$(setting OPENAI_API_KEY)" ] && [ "$BASE_URL" = "https://api.openai.com/v1" ]; then
    fail "LLM_PROVIDER is openai, but OPENAI_API_KEY is empty. Put your key in .env, or start with --ollama."
  fi
  say "Language models: the OpenAI API at $BASE_URL ($(setting OPENAI_MODEL gpt-4.1))"
  # A tiny chat call, so that a wrong address is found now instead of at the first question.
  KEY="$(setting OPENAI_API_KEY)"
  STATUS="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$BASE_URL/chat/completions" \
    -H "Content-Type: application/json" ${KEY:+-H "Authorization: Bearer $KEY"} \
    -d "{\"model\":\"$(setting OPENAI_MODEL gpt-4.1)\",\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}],\"max_tokens\":1}" || true)"
  case "$STATUS" in
    2*) ;;
    000) say "Warning: $BASE_URL/chat/completions can't be reached. Check OPENAI_BASE_URL in .env." ;;
    401|403) say "Warning: the OpenAI API refused the key ($STATUS). Check OPENAI_API_KEY in .env." ;;
    404|405) say "Warning: POST $BASE_URL/chat/completions answered $STATUS, so this isn't the address of the API. OPENAI_BASE_URL should be the root of the API, usually ending in /v1." ;;
    *) say "Warning: a test chat call answered $STATUS. Questions may fail; the application shows why." ;;
  esac
else
  OLLAMA_URL="$(setting OLLAMA_URL http://127.0.0.1:11434)"
  if ! curl -fsS --max-time 3 "$OLLAMA_URL/api/tags" >/dev/null 2>&1; then
    say "Warning: Ollama doesn't answer at $OLLAMA_URL. Start it yourself (ollama serve, or its system service); this script leaves it alone."
  fi
  say "Language models: Ollama at $OLLAMA_URL"
fi

say "Building and starting the containers"
docker compose up -d --build

say "Waiting for the research server"
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    say "Ready at http://127.0.0.1:$PORT, and on this computer's address for others on the network."
    say "Logs: npm run logs. Stop: npm run down."
    exit 0
  fi
  sleep 1
done
fail "The research server didn't answer in time. See: docker compose logs app"
