import { readFileSync } from "node:fs";
import { NORM_CATALOG, fullNormTitle } from "../../../../src/lib/ppk/norm-catalog";
const owner = JSON.parse(readFileSync(new URL("./owner-list-before-split.json", import.meta.url), "utf8")) as string[];
const bad = NORM_CATALOG.filter((doc, i) => fullNormTitle(doc) !== owner[i]);
console.log(`documents=${NORM_CATALOG.length} owner=${owner.length} withNote=${NORM_CATALOG.filter((d) => d.note).length} mismatches=${bad.length}`);
