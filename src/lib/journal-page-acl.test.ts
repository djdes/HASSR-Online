import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

import { ACCEPTANCE_DOCUMENT_TEMPLATE_CODES } from "@/lib/acceptance-document";

// A document or entry of a journal the person cannot read answers «not found»,
// like a foreign document; «Меркурий» answers «no access». Since 2026-12-17 the
// entry page and the «Меркурий» page are run for real with their imports
// replaced, not only matched against their source.
const require = createRequire(import.meta.url);

function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

/** Loads a page module with its imports replaced; unlisted imports are empty objects. */
function loadPage<T>(rel: string, mocks: Record<string, unknown>, real: readonly string[] = []): T {
  const output = ts.transpileModule(source(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const pageModule = { exports: {} as Record<string, unknown> };
  vm.runInNewContext(output, {
    module: pageModule,
    exports: pageModule.exports,
    Error,
    Promise,
    require: (id: string) => {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      if (real.includes(id) || id.startsWith("react")) return require(id);
      return {};
    },
  });
  return pageModule.exports as T;
}

class Stop extends Error {}
const NOT_FOUND = new Stop("NOT_FOUND");
const FORBIDDEN = new Stop("FORBIDDEN");
const PASSED = new Stop("PASSED_GUARD");

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "rendered";
  } catch (error) {
    if (error instanceof Stop) return error.message;
    throw error;
  }
}

const session = { user: { id: "u-cook", role: "cook", isRoot: false, organizationId: "org" } };
const translator = async () => Object.assign((key: string) => key, { rich: (key: string) => key, has: () => true });

function entryPage(canRead: boolean, entryOrg = "org") {
  const asked: string[] = [];
  const page = loadPage<{ default: (props: { params: Promise<{ code: string; entryId: string }> }) => Promise<unknown> }>(
    "src/app/(dashboard)/journals/[code]/[entryId]/page.tsx",
    {
      "next/navigation": { notFound: () => { throw NOT_FOUND; } },
      "next-intl/server": { getTranslations: translator, getLocale: async () => "ru" },
      "@/lib/auth-helpers": { requireAuth: async () => session, getActiveOrgId: () => "org" },
      "@/lib/source-journal-map": { resolveJournalCodeAlias: (code: string) => code },
      "@/lib/db": {
        db: { journalEntry: { findUnique: async () => ({ id: "e1", organizationId: entryOrg, template: { code: "fryer_oil" }, area: null, equipment: null }) } },
      },
      "@/lib/journal-acl": {
        aclActorFromSession: (s: typeof session) => ({ id: s.user.id, role: s.user.role, isRoot: s.user.isRoot }),
        hasJournalAccess: async (_actor: unknown, code: string) => { asked.push(code); return canRead; },
      },
      "@/lib/document-point-access": {
        canSeeDocumentPoint: async () => true,
        journalEntryPointId: () => null,
        findPointMismatch: async () => { throw PASSED; },
      },
    },
  );
  return { run: () => page.default({ params: Promise.resolve({ code: "fryer_oil", entryId: "e1" }) }), asked };
}

test("entry page: no read access to the journal → notFound()", async () => {
  const denied = entryPage(false);
  assert.equal(await outcome(denied.run), "NOT_FOUND");
  assert.deepEqual(denied.asked, ["fryer_oil"]);
  assert.equal(await outcome(entryPage(true).run), "PASSED_GUARD");
  // Another organization's entry is «not found» before any access check.
  const foreign = entryPage(true, "other-org");
  assert.equal(await outcome(foreign.run), "NOT_FOUND");
  assert.deepEqual(foreign.asked, []);
});

function mercuryPage(user: { role: string; isRoot: boolean }, allowed: string[] | null) {
  const page = loadPage<{ default: () => Promise<unknown> }>(
    "src/app/(dashboard)/mercury/page.tsx",
    {
      "next/navigation": { forbidden: () => { throw FORBIDDEN; } },
      "next-intl/server": { getTranslations: translator },
      "@/lib/auth-helpers": {
        requireAuth: async () => ({ user: { id: "u1", organizationId: "org", ...user } }),
        getActiveOrgId: () => { throw PASSED; },
      },
      "@/lib/journal-acl": {
        aclActorFromSession: () => ({}),
        getAllowedJournalCodes: async () => allowed,
      },
    },
    ["@/lib/mercury/page-access", "@/lib/role-access"],
  );
  return () => page.default();
}

test("«Меркурий»: management and readers of an acceptance journal open it, others get «no access»", async () => {
  assert.equal(await outcome(mercuryPage({ role: "manager", isRoot: false }, null)), "PASSED_GUARD");
  assert.equal(await outcome(mercuryPage({ role: "cook", isRoot: false }, ["hygiene", "med_books"])), "FORBIDDEN");
  assert.equal(await outcome(mercuryPage({ role: "cook", isRoot: false }, [ACCEPTANCE_DOCUMENT_TEMPLATE_CODES[0]])), "PASSED_GUARD");
  assert.equal(await outcome(mercuryPage({ role: "cook", isRoot: false }, null)), "PASSED_GUARD");
});

const DOC = "src/app/(dashboard)/journals/[code]/documents/[docId]";

test("document page: the not-found rule is journalDocumentVisible with the person's journal access", () => {
  // The rule itself is tested by behaviour in observer-minors.test.ts.
  const src = source(`${DOC}/page.tsx`);
  assert.match(
    src,
    /!document \|\|\s*!\(await journalDocumentVisible\(\{[\s\S]*?canSeePoint: \(buildingId\) => canSeeDocumentPoint\(session, buildingId\),\s*canRead: \(templateCode\) => hasJournalAccess\(aclActorFromSession\(session\), templateCode\),\s*\}\)\)\s*\) \{\s*notFound\(\);/,
  );
});

test("document layout: no crumbs for a journal the person cannot read", () => {
  const src = source(`${DOC}/layout.tsx`);
  assert.match(src, /\(await hasJournalAccess\(aclActorFromSession\(session\), document\.template\.code\)\) &&/);
});
