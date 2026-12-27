#!/bin/bash
set -euo pipefail

if [ -z "${CODE_B64:-}" ]; then
  echo "Errore: CODE_B64 non impostata." >&2
  exit 2
fi

if [ -n "${STDIN_B64:-}" ]; then
  printf '%s' "$STDIN_B64" | base64 -d > /tmp/stdin.txt
else
  : > /tmp/stdin.txt
fi

printf '%s' "$CODE_B64" | base64 -d > /tmp/main.rs
timeout 25s rustc --edition 2024 /tmp/main.rs -o /tmp/app
exec timeout 5s /tmp/app < /tmp/stdin.txt
