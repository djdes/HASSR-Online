#!/usr/bin/env bash
# Оборудование ВИП (2026-12-18): статусы СДЭК, повтор накладных, датчики,
# возврат комплекта, счета за аренду — POST /api/cron/equipment-ops.
# Строку crontab ставит scripts/install-equipment-ops-cron.sh на каждом
# деплое. CRON_SECRET берётся из .env приложения; в лог
# (~/wesetup-cron-equipment-ops.log) пишутся только сбои.
set -eo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$APP_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$APP_DIR/.env"
  set +a
fi
if [ -z "${CRON_SECRET:-}" ]; then
  echo "$(date -Is) [equipment-ops-cron] CRON_SECRET не задан в $APP_DIR/.env"
  exit 1
fi
BASE="${EQUIPMENT_OPS_CRON_BASE_URL:-http://127.0.0.1:3002}"
if ! curl -fsS -m 600 -o /dev/null -X POST -H "Authorization: Bearer $CRON_SECRET" "$BASE/api/cron/equipment-ops"; then
  echo "$(date -Is) [equipment-ops-cron] $BASE/api/cron/equipment-ops не ответил"
  exit 1
fi
