#!/usr/bin/env bash
set -euo pipefail

SPRING_JAR="/app/backend-spring/app.jar"
MEDIA_ENTRY="/app/backend-node/src/server.js"
FRONTEND_DIR="/app/frontend-build"

declare -a pids=()

shutdown() {
  for pid in "${pids[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done

  wait || true
}

trap shutdown SIGINT SIGTERM

echo "Starting Spring Boot API on port 8080..."
java -jar "$SPRING_JAR" &
pids+=("$!")

echo "Starting media server on port ${PORT:-3001}..."
node "$MEDIA_ENTRY" &
pids+=("$!")

echo "Starting frontend on port 3000..."
serve -s "$FRONTEND_DIR" -l 3000 &
pids+=("$!")

wait -n "${pids[@]}"
status=$?

shutdown
exit "$status"
