#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TAG="${TAG:-v1}"
ALL_RUNNERS=(python gcc java go rust)

if [ "$#" -gt 0 ]; then
  TARGETS=("$@")
else
  TARGETS=("${ALL_RUNNERS[@]}")
fi

for runner in "${TARGETS[@]}"; do
  dir="${SCRIPT_DIR}/${runner}"
  if [ ! -f "${dir}/Dockerfile" ]; then
    echo "Errore: runner '${runner}' non trovato (manca ${dir}/Dockerfile)." >&2
    echo "Runner disponibili: ${ALL_RUNNERS[*]} (gcc copre sia C che C++)" >&2
    exit 1
  fi

  image="thinker-runner-${runner}:${TAG}"
  echo "==> Build ${image} (${dir})"
  docker build -t "${image}" "${dir}"
done

echo "==> Completato. Immagini disponibili:"
docker images --format "table {{.Repository}}\t{{.Tag}}\t{{.Size}}" | grep -E "^(REPOSITORY|thinker-runner-)"
