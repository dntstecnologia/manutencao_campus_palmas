#!/usr/bin/env bash
set -euo pipefail

url="https://manutencao-staging.dnts.com.br/health"
ssh_key="/opt/data/.ssh/id_ed25519_diana_host"
host="root@2.25.201.233"
project_dir="/docker/manutencao-campus-palmas"

healthy() {
  curl --fail --silent --show-error --max-time 12 "$url" | grep -q '"status":"ok"'
}

healthy && exit 0
sleep 10
healthy && exit 0

status="$(ssh -i "$ssh_key" -o BatchMode=yes -o ConnectTimeout=10 "$host" \
  "docker ps --filter label=com.docker.compose.project=manutencao-campus-palmas --format '{{.Names}}|{{.Status}}'" 2>/dev/null || true)"

printf 'ALERTA: staging de Manutenção indisponível em %s. Containers: %s\n' "$(date --iso-8601=seconds)" "${status:-não consultados}"
printf 'Ação automática não executada. Verificar %s no host %s.\n' "$project_dir" "$host"
exit 1
