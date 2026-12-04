#!/usr/bin/env node
/**
 * Патч сборщика Next (webpack): публичные страницы не тянут JS кабинета.
 *
 * Что чиним. ClientReferenceManifestPlugin склеивает манифесты клиентских модулей
 * по «группе», а при вычислении группы выбрасывает route groups:
 * `app/(dashboard)/layout` → группа `app` — та же, что у `app/layout` и `app/page`.
 * Поэтому манифест layout кабинета вливается в манифест КАЖДОЙ страницы в корне
 * (главная, /blog, /dlya-kafe…), и для общих клиентских модулей (тема сайта,
 * next/script, lucide Icon, DomainMessagesProvider) список чанков берётся из
 * входа кабинета. Итог на проде 28.11.2026: главная wesetup.ru грузит
 * `chunks/app/(dashboard)/layout-*.js` — 344 КБ JS кабинета, который гость
 * не использует.
 *
 * Патч: при сборке манифеста страницы пропускаем манифесты входов, лежащих внутри
 * route group (`(name)`), если страница не находится в той же папке. Параллельные
 * слоты (`@slot`) и перехваты (`(.)`, `(..)`, `(...)`) не трогаем — для них
 * склейка по группе и задумана. Ошибка в Next есть и в 16.4.6 (проверено).
 *
 * Скрипт идемпотентный, запускается в `npm run build`. Не нашёл места для правки
 * (Next обновили) — предупреждает и выходит с кодом 0: сборка идёт как раньше,
 * без патча. Проверка — `node scripts/patch-next-flight-manifest.mjs --check`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MARK = "/* wesetup: route-group manifest patch */";
const PREDICATE = `function __wsForeignRouteGroup(entryName, pageName) {
    if (!entryName) return false;
    const dir = entryName.slice(0, entryName.lastIndexOf('/'));
    if (dir.includes('/@')) return false;
    if (!dir.split('/').some((p)=>/^\\([^.)][^)]*\\)$/.test(p))) return false;
    const pageDir = pageName.slice(0, pageName.lastIndexOf('/'));
    return !(pageDir === dir || pageDir.startsWith(dir + '/'));
}`;

/** Предикат патча как функция — для тестов: true = манифест входа не вливать в страницу. */
export const foreignRouteGroup = new Function(`${PREDICATE}; return __wsForeignRouteGroup;`)();

const EDITS = [
  {
    name: "helpers",
    from: "const PLUGIN_NAME = 'ClientReferenceManifestPlugin';",
    to: `${MARK}\nconst __wsEntryOf = new WeakMap();\n${PREDICATE}\nconst PLUGIN_NAME = 'ClientReferenceManifestPlugin';`,
  },
  {
    name: "remember entry",
    from: "manifestsPerGroup.get(groupName).push(manifest);",
    to: "manifestsPerGroup.get(groupName).push(manifest);\n            __wsEntryOf.set(manifest, entryName);",
  },
  {
    name: "skip foreign group",
    from: /(for \(const segment of segments\)\{\s*for \(const manifest of manifestsPerGroup\.get\(group\) \|\| \[\]\)\{)(\s*)(mergeManifest\(mergedManifest, manifest\);)/,
    to: "$1$2if (__wsForeignRouteGroup(__wsEntryOf.get(manifest), pageName)) continue;$2$3",
  },
];

/** Правит исходник плагина. status: "patched" | "already" | "mismatch" (тогда missing — что не нашлось). */
export function patchSource(src) {
  if (src.includes(MARK)) return { status: "already", src };
  for (const e of EDITS) {
    const count = typeof e.from === "string"
      ? src.split(e.from).length - 1
      : (src.match(new RegExp(e.from.source, "g")) || []).length;
    if (count !== 1) return { status: "mismatch", missing: `${e.name} (${count})`, src };
    src = src.replace(e.from, e.to);
  }
  return { status: "patched", src };
}

export function pluginPath() {
  const require = createRequire(import.meta.url);
  return path.join(path.dirname(require.resolve("next/package.json")), "dist/build/webpack/plugins/flight-manifest-plugin.js");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const check = process.argv.includes("--check");
  const file = pluginPath();
  const res = patchSource(readFileSync(file, "utf8"));
  if (res.status === "already") {
    console.log("[patch-next] flight-manifest-plugin: уже пропатчен");
  } else if (res.status === "mismatch") {
    console.warn(`[patch-next] ВНИМАНИЕ: не найдено место «${res.missing}» — Next изменился, патч не применён (сборка пойдёт без него). Файл: ${file}`);
    process.exit(check ? 1 : 0);
  } else if (check) {
    console.log("[patch-next] все места для патча найдены (файл не изменён: --check)");
  } else {
    writeFileSync(file, res.src);
    console.log("[patch-next] flight-manifest-plugin пропатчен: манифесты route groups не попадают на чужие страницы");
  }
}
