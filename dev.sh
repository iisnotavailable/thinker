#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.yml"
PIDS=()
CLEANED_UP=0

if [ "${1:-}" = "stop" ]; then
  echo "==> Fermo Azurite e Cosmos DB..."
  docker compose -f "${COMPOSE_FILE}" --profile fase3 stop
  exit 0
fi

for cmd in docker bun curl; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "Errore: comando '${cmd}' non trovato nel PATH." >&2
    exit 1
  fi
done

if [ ! -f "${ROOT_DIR}/.env" ]; then
  echo "Errore: manca ${ROOT_DIR}/.env" >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Errore: Docker non è in esecuzione. Avvialo e riprova." >&2
  exit 1
fi

port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltn "( sport = :${port} )" 2>/dev/null | grep -q LISTEN
  else
    return 1
  fi
}

if port_in_use 3000; then
  echo "Errore: la porta 3000 è già occupata (API già attiva?)." >&2
  exit 1
fi

if port_in_use 5173; then
  echo "Errore: la porta 5173 è già occupata (Vite già attivo?)." >&2
  exit 1
fi

cleanup() {
  if [ "${CLEANED_UP}" -eq 1 ]; then
    return
  fi
  CLEANED_UP=1
  trap - INT TERM EXIT

  if [ "${#PIDS[@]}" -gt 0 ]; then
    echo ""
    echo "==> Arresto API, Worker e Frontend..."
    for pid in "${PIDS[@]}"; do
      kill -TERM -- "-${pid}" 2>/dev/null || true
    done

    sleep 1

    for pid in "${PIDS[@]}"; do
      if kill -0 -- "-${pid}" 2>/dev/null; then
        kill -KILL -- "-${pid}" 2>/dev/null || true
      fi
    done

    wait "${PIDS[@]}" 2>/dev/null || true
  fi

  echo "==> Servizi app arrestati. (Per fermare anche Docker: ./dev.sh stop)"
}

trap cleanup INT TERM EXIT

echo "==> Avvio Azurite e Cosmos DB (docker compose --profile fase3)..."
docker compose -f "${COMPOSE_FILE}" --profile fase3 up -d

echo -n "==> Attendo Cosmos DB Emulator (http://127.0.0.1:8080/ready)"
cosmos_ready=0
for _ in $(seq 1 60); do
  if curl -sf --max-time 2 http://127.0.0.1:8080/ready >/dev/null 2>&1; then
    cosmos_ready=1
    break
  fi
  echo -n "."
  sleep 1
done
echo ""

if [ "${cosmos_ready}" -ne 1 ]; then
  echo "Errore: Cosmos DB non ha risposto entro 60s." >&2
  echo "Controlla i log con: docker compose -f ${COMPOSE_FILE} logs cosmosdb --tail 30" >&2
  exit 1
fi

azurite_ready=0
for _ in $(seq 1 15); do
  if (echo > /dev/tcp/127.0.0.1/10000) 2>/dev/null; then
    azurite_ready=1
    break
  fi
  sleep 1
done

if [ "${azurite_ready}" -ne 1 ]; then
  echo "Errore: Azurite non risponde sulla porta 10000." >&2
  exit 1
fi

start_service() {
  local name="$1"
  local dir="$2"
  shift 2

  setsid bash -c '
    name="$1"
    dir="$2"
    shift 2
    cd "$dir" || exit 1
    "$@" 2>&1 | while IFS= read -r line || [ -n "$line" ]; do
      printf "[%s] %s\n" "$name" "$line"
    done
  ' _ "$name" "$dir" "$@" &

  PIDS+=("$!")
}

echo "==> Avvio API, Worker e Frontend..."
echo "    Frontend:             http://localhost:5173"
echo "    API:                  http://localhost:3000 (health: /health)"
echo "    Cosmos Data Explorer: http://localhost:1234"
echo "    Premi Ctrl+C per fermare i 3 processi."
echo ""

start_service "api" "${ROOT_DIR}/api" bun run dev:api
start_service "worker" "${ROOT_DIR}/api" bun run dev:worker
start_service "web" "${ROOT_DIR}/frontend" bun run dev

wait -n "${PIDS[@]}" || true
echo ""
echo "==> Uno dei processi è terminato; chiudo anche gli altri."
