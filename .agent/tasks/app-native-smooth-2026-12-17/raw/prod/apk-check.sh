#!/usr/bin/env bash
# The APK that https://wesetup.ru/download/android hands out, after «APK на сайт».
# Usage: bash apk-check.sh > apk-check.txt
set -u
BT=/opt/android-sdk/build-tools/36.0.0
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "# Published site APK, checked $(date -u +%FT%TZ)"
gh api repos/djdes/HASSR-Online/releases/tags/wesetup-app-latest > "$TMP/release.json"
echo "release: $(jq -r '.name' "$TMP/release.json") — published $(jq -r '.published_at' "$TMP/release.json")"
jq -r '.assets[] | "asset: \(.name), \(.size) bytes"' "$TMP/release.json"

# The same path a phone takes: the site link, then the redirect to the release file.
curl -sL -m 300 --retry 3 --retry-all-errors -o "$TMP/wesetup.apk" https://wesetup.ru/download/android
size=$(wc -c < "$TMP/wesetup.apk" | tr -d ' ')
sum=$(sha256sum "$TMP/wesetup.apk" | cut -d' ' -f1)
echo "downloaded via /download/android: $size bytes"
if jq -r '.body' "$TMP/release.json" | grep -qi "$sum"; then
  echo "sha256: $sum (matches the release body)"
else
  echo "sha256: $sum (NOT found in the release body)"
fi

echo
echo "## aapt2 dump badging"
"$BT/aapt2" dump badging "$TMP/wesetup.apk" 2>/dev/null | grep -E "^(package:|minSdkVersion|targetSdkVersion|sdkVersion|native-code|uses-permission: name='android.permission.CAMERA')"

echo
echo "## apksigner verify --print-certs"
"$BT/apksigner" verify --print-certs "$TMP/wesetup.apk" 2>/dev/null | grep -E "certificate (DN|SHA-256)"
"$BT/apksigner" verify "$TMP/wesetup.apk" >/dev/null 2>&1
echo "verify exit: $?"

echo
echo "## ML Kit barcode model and scanner library inside the APK"
unzip -l "$TMP/wesetup.apk" | grep -E "mlkit_barcode_models/|libbarhopper" | awk '{print $1, $4}'
