#!/usr/bin/env bash
# Production probes after the merge (no login, public pages only).
# Usage: bash prod-checks.sh > prod-checks.txt
set -u
BASE=https://wesetup.ru
ANDROID_UA='Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WeSetupApp/1.2.1 (android)'
IOS_UA='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WeSetupApp/1.2.1 (ios)'
CHROME_UA='Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
TMP=$(mktemp -d)

fetch() { # name, ua, path, [cookie]
  local name=$1 ua=$2 path=$3 cookie=${4:-}
  local args=(-s -m 60 --retry 3 --retry-all-errors -A "$ua" -o "$TMP/$name.html" -w '%{http_code}')
  [ -n "$cookie" ] && args+=(-b "$cookie")
  local code
  code=$(curl "${args[@]}" "$BASE$path")
  echo "## $name: GET $path → $code, $(wc -c < "$TMP/$name.html" 2>/dev/null || echo 0) bytes"
}

viewport() { grep -o '<meta name="viewport"[^>]*>' "$TMP/$1.html" | head -1; }
count() { grep -oE "$2" "$TMP/$1.html" | wc -l | tr -d ' '; }

echo "# Production probes, $(date -u +%FT%TZ)"
echo
echo "## build-info: $(curl -s -m 30 --retry 3 --retry-all-errors "$BASE/api/build-info")"
echo

fetch login-android "$ANDROID_UA" /mini/login
echo "viewport: $(viewport login-android)"
echo "login choice block: $(count login-android 'data-testid="mini-login-choice"'), email: $(count login-android 'data-testid="mini-login-email"'), qr: $(count login-android 'data-testid="mini-login-qr"'), helper: $(count login-android 'data-testid="login-helper"'), instructions: $(count login-android 'data-testid="login-instructions"')"
echo
fetch login-ios "$IOS_UA" /mini/login
echo "viewport: $(viewport login-ios)"
echo
fetch login-chrome "$CHROME_UA" /mini/login
echo "viewport: $(viewport login-chrome)"
echo
fetch kiosk-android "$ANDROID_UA" /mini/kiosk 'wesetup.kiosk=deleted-device-token'
echo "viewport: $(viewport kiosk-android)"
echo "choice context kiosk: $(count kiosk-android 'data-context="kiosk"'), dock elements: $(grep -cE '<[a-z]+[^>]*[[:space:]]data-kiosk-dock([[:space:]=>])' "$TMP/kiosk-android.html"), gear: $(count kiosk-android 'kiosk-settings-link'), back arrow: $(count kiosk-android 'data-testid="kiosk-back"')"
echo

echo "## /mini-sw.js"
curl -s -m 60 --retry 3 --retry-all-errors "$BASE/mini-sw.js" -o "$TMP/sw.js"
echo "bytes: $(wc -c < "$TMP/sw.js"), android cover script: $(grep -c 'wesetupapp/' "$TMP/sw.js")"
echo

echo "## /download/android"
curl -s -m 60 --retry 3 --retry-all-errors -o /dev/null -D - "$BASE/download/android" | grep -iE '^(HTTP|location)' | tr -d '\r'
echo

fetch landing "$CHROME_UA" /
echo "QR dialog trigger: $(count landing 'data-app-qr-open')"
rm -rf "$TMP"
