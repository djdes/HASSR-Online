#!/usr/bin/env bash
# Резервные копии журналов (2026-12-15): ночные версии изменившихся
# документов и уборка версий старше 30 дней — POST /api/cron/journal-versions.
# Строку crontab ставит scripts/install-journal-versions-cron.sh на каждом
# деплое. CRON_SECRET берётся из .env приложения; в лог
# (~/wesetup-cron-journal-versions.log) пишутся только сбои.
set -eo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$APP_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$APP_DIR/.env"
  set +a
fi
if [ -z "${CRON_SECRET:-}" ]; then
  echo "$(date -Is) [journal-versions-cron] CRON_SECRET не задан в $APP_DIR/.env"
  exit 1
fi
BASE="${JOURNAL_VERSIONS_CRON_BASE_URL:-http://127.0.0.1:3002}"
if ! curl -fsS -m 900 -o /dev/null -X POST -H "Authorization: Bearer $CRON_SECRET" "$BASE/api/cron/journal-versions"; then
  echo "$(date -Is) [journal-versions-cron] $BASE/api/cron/journal-versions не ответил"
  exit 1
fi
