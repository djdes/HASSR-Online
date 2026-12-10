import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { typecheckTargets } from "../../../scripts/typecheck-changed.mjs";

test("typecheck:changed: только .ts/.tsx из src и корня, без .d.ts, исключённых и удалённых", () => {
  const exists = (file: string) => file !== "src/lib/gone.ts";
  assert.deepEqual(
    typecheckTargets(
      [
        "src/lib/a.ts",
        ["src", "app", "b.tsx"].join("\\"),
        "src/i18n/message-contract.d.ts",
        "src/lib/cleaning-ventilation-checklist-pdf.ts",
        "src/lib/gone.ts",
        "prisma/seed.ts",
        "scripts/x.mjs",
        "proxy.ts",
        "src/lib/a.ts",
      ],
      exists
    ),
    ["proxy.ts", "src/app/b.tsx", "src/lib/a.ts"]
  );
  assert.match(readFileSync("package.json", "utf8"), /"typecheck:changed": "node scripts\/typecheck-changed\.mjs"/);
});
