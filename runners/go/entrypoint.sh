#!/bin/sh
set -eu

if [ -z "${CODE_B64:-}" ]; then
  echo "Errore: CODE_B64 non impostata." >&2
  exit 2
fi

if [ -n "${STDIN_B64:-}" ]; then
  printf '%s' "$STDIN_B64" | base64 -d > /tmp/stdin.txt
else
  : > /tmp/stdin.txt
fi

mkdir -p /tmp/gocache /tmp/gopath /tmp/gomodcache
printf '%s' "$CODE_B64" | base64 -d > /tmp/main.go
timeout 30s go build -o /tmp/app /tmp/main.go
exec timeout 5s /tmp/app < /tmp/stdin.txt
