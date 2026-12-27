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

printf '%s' "$CODE_B64" | base64 -d > /tmp/Main.java
timeout 20s javac -J-Xmx256m -d /tmp /tmp/Main.java
exec timeout 10s java -Xmx256m -XX:ReservedCodeCacheSize=64m -cp /tmp Main < /tmp/stdin.txt
