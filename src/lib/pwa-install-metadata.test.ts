import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { iosStartupImages } from "@/lib/pwa-assets";
import { pwaInstallMetadata } from "@/lib/pwa-install-metadata";

test("теги установки: манифест на языке страницы, подпись «WeSetup», полный экран и заставки", () => {
  for (const [locale, manifest] of [
    ["ru", "/manifest.json"],
    ["en", "/manifest-en.json"],
    ["uz", "/manifest-uz.json"],
  ] as const) {
    const meta = pwaInstallMetadata(locale);
    assert.equal(meta.manifest, manifest, locale);
    assert.deepEqual(
      meta.appleWebApp,
      { capable: true, title: "WeSetup", statusBarStyle: "black-translucent", startupImage: iosStartupImages() },
      locale,
    );
    // iOS до 16.4 манифест не читает: без старого тега значок открыл бы вкладку Safari.
    assert.deepEqual(meta.other, { "apple-mobile-web-app-capable": "yes" }, locale);
  }
});

test("кабинет и страница установки на iPhone ставят один и тот же набор тегов", () => {
  for (const file of ["src/app/mini/layout.tsx", "src/app/iphone/page.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /\.\.\.pwaInstallMetadata\(locale\)/, file);
    assert.doesNotMatch(source, /appleWebApp|apple-mobile-web-app-capable/, `${file}: свои теги Apple мимо общего набора`);
  }
});
