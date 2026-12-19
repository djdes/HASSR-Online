import assert from "node:assert/strict";
import { test } from "node:test";

import { ANDROID_APK_FILE, ANDROID_APK_RELEASE_TAG, ANDROID_APK_URL } from "./app-links";
import { createReleaseLookup, parseAndroidRelease } from "./android-release.server";

const asset = {
  name: ANDROID_APK_FILE, browser_download_url: ANDROID_APK_URL,
  state: "uploaded", size: 18785995, digest: "sha256:" + "a".repeat(64),
};
const release = {
  name: "WeSetup для Android 1.3.1 (сборка 8)", tag_name: ANDROID_APK_RELEASE_TAG,
  draft: false, prerelease: false, published_at: "2026-12-18T17:01:55Z", assets: [asset],
};

test("only the production channel and complete public APK are offered", () => {
  assert.deepEqual(parseAndroidRelease(release), { version: "1.3.1", build: 8, size: asset.size, sha256: "a".repeat(64) });
  for (const change of [
    { draft: true }, { prerelease: true }, { tag_name: "other" }, { published_at: null },
    { name: "WeSetup для Android — тестовая сборка 1.3.1 (сборка 8)" },
    { name: "WeSetup для Android latest (сборка 8)" }, { name: "WeSetup для Android 1.3.1 (сборка 0)" },
    { assets: [] }, { assets: [{ ...asset, browser_download_url: "https://example.org/wesetup.apk" }] },
    { assets: [{ ...asset, state: "pending" }] }, { assets: [{ ...asset, size: 0 }] },
    { assets: [{ ...asset, digest: null }] },
    { assets: [{ ...asset, digest: "sha256:wrong" }] },
    { assets: [{ ...asset, size: 128 * 1024 * 1024 + 1 }] },
    { assets: [{ ...asset, size: 1.5 }] },
  ]) assert.equal(parseAndroidRelease({ ...release, ...change }), null);
  assert.equal(parseAndroidRelease(null), null);
});

test("concurrent checks share one lookup, including on failure, and a withdrawn release expires", async () => {
  let now = 0;
  let calls = 0;
  const lookup = createReleaseLookup(async () => {
    calls++;
    if (calls === 1) throw new Error("offline");
    return calls === 2 ? parseAndroidRelease(release) : null;
  }, () => now);
  assert.deepEqual(await Promise.all([lookup(), lookup()]), [null, null]);
  now = 299_999;
  assert.equal(await lookup(), null);
  assert.equal(calls, 1);
  now++;
  assert.equal((await lookup())?.build, 8);
  assert.equal((await lookup())?.build, 8);
  assert.equal(calls, 2);
  now += 300_000;
  assert.equal(await lookup(), null);
  assert.equal(calls, 3);
});
