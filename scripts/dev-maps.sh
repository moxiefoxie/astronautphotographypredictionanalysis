#!/bin/sh
# Dedicated local service and persistent model worker. Run alongside scripts/dev.sh.
set -eu
cd "$(dirname "$0")/.."
export PYTHONPATH="$PWD/backend${PYTHONPATH:+:$PYTHONPATH}"
export NATIVE_MAP_CACHE_BYTES="${NATIVE_MAP_CACHE_BYTES:-250000000}"
.venv/bin/uvicorn app.native_service:app --host 127.0.0.1 --port 8011 &
service_pid=$!
../kd490_proposal/.venv/bin/python -m app.native_worker_dispatch &
worker_pid=$!
trap 'kill "$service_pid" "$worker_pid" 2>/dev/null || true' EXIT INT TERM
wait "$worker_pid"
