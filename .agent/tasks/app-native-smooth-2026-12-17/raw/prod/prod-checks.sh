#!/usr/bin/env bash
# Production probes after the merge of #605 (public pages only, no login).
# Usage: bash prod-checks.sh EXPECTED_SHA > prod-checks.txt
set -u
BASE=https://wesetup.ru
EXPECTED_SHA=${1:-}
ANDROID_UA='Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WeSetupApp/1.3.0 (android)'
CHROME_UA='Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# GET with retries; the outbound proxy sometimes cuts a request (code 000).
get() { # out-file, ua, url → prints the HTTP code
  local out=$1 ua=$2 url=$3 code=000 i
  for i in 1 2 3; do
    code=$(curl -s -m 90 --retry 2 --retry-all-errors -A "$ua" -o "$out" -w '%{http_code}' "$url")
    [ "$code" != "000" ] && break
    sleep 3
  done
  echo "$code"
}
count() { grep -oF -- "$2" "$1" | wc -l | tr -d ' '; }

echo "# Production probes, $(date -u +%FT%TZ)"
echo

info=$(curl -s -m 30 --retry 3 --retry-all-errors "$BASE/api/build-info")
echo "## build-info: $info"
if [ -n "$EXPECTED_SHA" ]; then
  case "$info" in
    *"\"fullBuildId\":\"$EXPECTED_SHA\""*) echo "serves the merge commit $EXPECTED_SHA: yes" ;;
    *) echo "serves the merge commit $EXPECTED_SHA: NO" ;;
  esac
fi
echo

# 1. Lite mode and page transitions (AC8–AC9): the head script and the CSS.
code=$(get "$TMP/login.html" "$ANDROID_UA" "$BASE/mini/login")
echo "## /mini/login (app UA): $code, $(wc -c < "$TMP/login.html") bytes"
echo "html data-wesetup-app=android: $(count "$TMP/login.html" 'data-wesetup-app="android"')"
echo "lite flag script (setAttribute(\"data-lite\")): $(count "$TMP/login.html" 'setAttribute("data-lite"')"
echo "transition gate (pagereveal listener): $(count "$TMP/login.html" 'addEventListener("pagereveal"')"
css_total=0; vt=0; lite=0; names=0
for href in $(grep -oE 'href="/_next/static/[^"]+\.css[^"]*"' "$TMP/login.html" | sed 's/^href="//; s/"$//' | sort -u); do
  css_total=$((css_total + 1))
  curl -s -m 60 --retry 3 --retry-all-errors -o "$TMP/style.css" "$BASE$href"
  vt=$((vt + $(count "$TMP/style.css" '@view-transition')))
  lite=$((lite + $(count "$TMP/style.css" 'html[data-lite]')))
  names=$((names + $(count "$TMP/style.css" 'view-transition-name:wesetup-')))
done
echo "stylesheets: $css_total; @view-transition rules: $vt; html[data-lite] rules: $lite; named layers (wesetup-*): $names"
echo

# 2. The offline screen the app keeps a copy of (AC3) and the hidden sync page (AC4).
for path in /mini-offline /mini-offline/sync; do
  code=$(get "$TMP/page.html" "$ANDROID_UA" "$BASE$path")
  echo "## $path (app UA): $code, $(wc -c < "$TMP/page.html") bytes"
done
echo

# 3. Service worker: 502/503/504 lead to the offline screen (AC3).
code=$(get "$TMP/sw.js" "$CHROME_UA" "$BASE/mini-sw.js")
echo "## /mini-sw.js: $code, $(wc -c < "$TMP/sw.js") bytes"
echo "gateway-error check (status === 502 || 503 || 504): $(count "$TMP/sw.js" 'status === 502 || status === 503 || status === 504')"
echo

# 4. The site APK link.
echo "## /download/android"
curl -s -m 60 --retry 3 --retry-all-errors -o /dev/null -D - "$BASE/download/android" | grep -iE '^(HTTP/[0-9.]+ [0-9]+|location)' | tr -d '\r'
