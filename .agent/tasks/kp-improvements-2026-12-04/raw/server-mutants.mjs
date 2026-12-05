import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const FILE = "src/lib/client-documents.server.ts";
const TEST = "src/lib/client-documents.server.test.ts";
const original = readFileSync(FILE, "utf8");
const mutants = [
  ["M1 refused letter keeps the row", "  if (!result.ok) {\n    await deleteProposalLink(linkId);\n", "  if (!result.ok) {\n"],
  ["M2 throwing letter keeps the row", "  } catch (error) {\n    await deleteProposalLink(linkId);\n    throw error;", "  } catch (error) {\n    throw error;"],
  ["M3 promo code kept with KP prices", "promoCode: prices ? null : args.promoCode,", "promoCode: args.promoCode,"],
  ["M4 clear with JSON null, not DbNull", ": Prisma.DbNull },", ": null },"],
  ["M5 no 409 without stored prices", "    if (!prices) return { ok: false as const, status: 409, error: INDIVIDUAL_PRICES_MISSING };\n", ""],
  ["M6 stored prices not passed on", "    individual: prices,\n", "    individual: null,\n"],
  ["M7 letter without the link", "const url = proposalLinkUrl(linkId);", "const url = \"\";"],
  ["M8 success returns no linkId", "  return { result, warnings: rendered.warnings, linkId };\n}", "  return { result, warnings: rendered.warnings, linkId: null };\n}"],
  ["M9 stored prices lose objects", "objects: individual.objects ?? null,", "objects: null,"],
];
let survived = 0;
try {
  for (const [name, from, to] of mutants) {
    const count = original.split(from).length - 1;
    if (count !== 1) throw new Error(`${name}: expected exactly one match, found ${count}`);
    writeFileSync(FILE, original.replace(from, to));
    const run = spawnSync(process.execPath, ["--import", "tsx", "--test", TEST], { encoding: "utf8" });
    const out = `${run.stdout}${run.stderr}`;
    const fail = Number(/# fail (\d+)/.exec(out)?.[1] ?? "-1");
    const failed = [...out.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]).join(" | ");
    const killed = run.status !== 0 && fail > 0;
    if (!killed) survived += 1;
    console.log(`${killed ? "KILLED  " : "SURVIVED"} ${name}: exit=${run.status} fail=${fail}${failed ? ` → ${failed}` : ""}`);
  }
} finally {
  writeFileSync(FILE, original);
}
console.log(`survived: ${survived}/${mutants.length}`);
