#!/usr/bin/env node
// Проверка типов только изменённых файлов (2026-12-10): полный
// `npm run typecheck` на слабой машине не укладывается в память и время.
// Берёт те же изменённые файлы, что `test:changed` (ветка против
// origin/master + незакоммиченное + новые), и проверяет их вместе со всем,
// что они импортируют, — но не тех, кто импортирует их. Полную проверку
// по-прежнему делает CI (`Type-check`) и `npm run typecheck`.
//
//   npm run typecheck:changed
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { detectChangedFiles } from "./test-changed.mjs";

const ROOT_FILES = new Set(["middleware.ts", "proxy.ts", "next.config.ts"]);
// Как в tsconfig.json: эти файлы из проверки исключены.
const EXCLUDED = new Set([
  "src/components/journals/cleaning-ventilation-checklist-document-client.tsx",
  "src/lib/cleaning-ventilation-checklist-document.ts",
  "src/lib/cleaning-ventilation-checklist-pdf.ts",
]);

/**
 * Изменённые файлы, которые входят в `tsconfig.typecheck.json`.
 * @param {string[]} files
 * @param {(file: string) => boolean} [exists]
 * @returns {string[]}
 */
export function typecheckTargets(files, exists = (file) => existsSync(file)) {
  const targets = new Set();
  for (const raw of files) {
    const file = raw.replace(/\\/g, "/");
    if (!/\.(ts|tsx)$/.test(file) || file.endsWith(".d.ts")) continue;
    if (!(file.startsWith("src/") || ROOT_FILES.has(file))) continue;
    if (EXCLUDED.has(file) || !exists(file)) continue;
    targets.add(file);
  }
  return Array.from(targets).sort();
}

function main() {
  const cwd = process.cwd();
  const targets = typecheckTargets(detectChangedFiles(cwd));
  if (targets.length === 0) {
    console.log("[typecheck:changed] изменённых .ts/.tsx в src нет — проверять нечего");
    return 0;
  }
  console.log(`[typecheck:changed] ${targets.length} изменённых файлов (и их импорты):`);
  for (const file of targets) console.log(`  • ${file}`);
  const configPath = path.join(cwd, "tsconfig.changed.tmp.json");
  writeFileSync(
    configPath,
    JSON.stringify(
      {
        extends: "./tsconfig.typecheck.json",
        // Глобальные объявления (next-auth, next-intl, контракт сообщений).
        include: ["src/**/*.d.ts"],
        files: targets,
      },
      null,
      2
    )
  );
  try {
    const result = spawnSync(
      process.execPath,
      ["--max-old-space-size=8192", "./node_modules/typescript/bin/tsc", "--noEmit", "--skipLibCheck", "-p", configPath],
      { cwd, stdio: "inherit" }
    );
    if (result.status === 0) console.log("[typecheck:changed] ✓ ошибок типов нет");
    return result.status ?? 1;
  } finally {
    rmSync(configPath, { force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main();
}
