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

MODE="${LANG_MODE:-cpp}"
if [ "$MODE" = "c" ]; then
  printf '%s' "$CODE_B64" | base64 -d > /tmp/main.c
  timeout 15s gcc -O2 -Wall -std=c17 /tmp/main.c -o /tmp/app -lm
else
  printf '%s' "$CODE_B64" | base64 -d > /tmp/main.cpp
  timeout 15s g++ -O2 -Wall -std=c++20 /tmp/main.cpp -o /tmp/app
fi

exec timeout 5s /tmp/app < /tmp/stdin.txt
