#!/usr/bin/env bash
set -euo pipefail

base_url="${1:-https://staging.manutencao.dnts.com.br}"
host="${base_url#https://}"
host="${host%%/*}"

tmp_body="$(mktemp)"
trap 'rm -f "$tmp_body"' EXIT

status="$(curl --fail-with-body --silent --show-error --location --output "$tmp_body" --write-out '%{http_code}' --max-time 20 "$base_url/")"
[[ "$status" == "200" ]]
grep -q 'Manutenção' "$tmp_body"

health="$(curl --fail-with-body --silent --show-error --max-time 10 "$base_url/health")"
grep -q '"status":"ok"' <<<"$health"

protected_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 10 "$base_url/api/work-orders")"
[[ "$protected_status" == "403" ]]

certificate_end="$(openssl s_client -connect "$host:443" -servername "$host" </dev/null 2>/dev/null | openssl x509 -noout -enddate)"

printf 'PUBLIC_ROOT=200\nHEALTH=%s\nUNAUTH_WORK_ORDERS=403\nCERTIFICATE_%s\n' "$health" "$certificate_end"
