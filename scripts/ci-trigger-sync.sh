#!/usr/bin/env bash
# Shared CI fallback: trigger the Ingest Pipeline via secret-authenticated
# POST /api/jobs/sync when the service-role CLI path is unavailable.
#
# Usage: scripts/ci-trigger-sync.sh <cadence>
# Env:   APP_URL, CRON_SECRET (required)
#        SECTOR_INPUT (optional; "all" or empty means no filter)
#        MAX_Q (optional; integer 1..5, only sent when set)
set -euo pipefail

CADENCE="${1:?cadence argument required (fast|full|direct|quota)}"

if [ -z "${APP_URL:-}" ] || [ -z "${CRON_SECRET:-}" ]; then
  echo "ERROR: Configure NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (recommended) or APP_URL + CRON_SECRET." >&2
  exit 1
fi

SECTOR=""
if [ -n "${SECTOR_INPUT:-}" ] && [ "${SECTOR_INPUT}" != "all" ]; then
  SECTOR="${SECTOR_INPUT}"
fi

if [ -n "${MAX_Q:-}" ]; then
  if ! [[ "${MAX_Q}" =~ ^[1-5]$ ]]; then
    echo "ERROR: MAX_Q must be an integer between 1 and 5 (got '${MAX_Q}')." >&2
    exit 1
  fi
fi

PAYLOAD="$(jq -n \
  --arg cadence "${CADENCE}" \
  --arg sector "${SECTOR}" \
  --arg maxq "${MAX_Q:-}" \
  '{persist: true, cadence: $cadence}
   + (if $sector != "" then {sector: $sector} else {} end)
   + (if $maxq != "" then {maxQueries: ($maxq | tonumber)} else {} end)')"

ENDPOINT="${APP_URL%/}/api/jobs/sync"
echo "Calling POST ${ENDPOINT} (cadence=${CADENCE})"
curl --silent --show-error --fail-with-body \
  --max-time 300 \
  -X POST "${ENDPOINT}" \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  -H "Content-Type: application/json" \
  -d "${PAYLOAD}"
echo ""
