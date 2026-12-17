/*
 * Print the crawl as a page × account matrix.
 *   node matrix.cjs crawl.json [filterRegex] [--md]
 * Cell: . ok, F forbidden, N not found, R→x redirect (x = first letters of target), L login, E error, ? other.
 */
const fs = require("node:fs");
const d = JSON.parse(fs.readFileSync(process.argv[2] || "crawl.json", "utf8"));
const filter = process.argv[3] && !process.argv[3].startsWith("--") ? new RegExp(process.argv[3]) : null;
const keys = Object.keys(d).filter((k) => d[k].session);
const short = {
  owner: "own", manager: "mgr", legacy_owner: "lgO", head_chef: "chf", technologist: "tch", cook_list: "cLs", cook_auto: "cAu",
  cook_nopos: "cNo", cook_personal: "cPr", waiter: "wtr", settings_cook: "sCk", observer: "obs", observer_journals: "obJ",
  observer_manager: "obM", control_group: "ctl", control_manager: "ctM", cashier: "csh", cook_admin_preset: "cAd",
  head_chef_admin_preset: "hAd", manager_cook_preset: "mCk", archived: "arc", net_owner: "nOw", net_point_manager: "nPm",
  net_point_cook: "nPc", root: "rt",
};
function cell(p) {
  if (!p) return "  ";
  switch (p.kind) {
    case "ok": return " .";
    case "forbidden": return " F";
    case "notfound": return " N";
    case "login": return " L";
    case "error": return " E";
    case "redirect": {
      const loc = (p.loc || "").replace(/\?.*$/, "");
      const seg = loc.split("/")[1] || "/";
      return ">" + seg.slice(0, 1);
    }
    default: return " ?";
  }
}
const paths = new Set();
for (const k of keys) for (const p of d[k].pages) if (!filter || filter.test(p.path)) paths.add(p.path);
const sorted = [...paths].sort();
const width = Math.min(60, Math.max(...sorted.map((p) => p.length)));
console.log("".padEnd(width) + " " + keys.map((k) => (short[k] || k).padStart(3)).join(""));
for (const p of sorted) {
  const row = keys.map((k) => " " + cell(d[k].pages.find((x) => x.path === p))).join("");
  console.log((p.length > width ? p.slice(0, width - 1) + "…" : p).padEnd(width) + " " + row);
}
