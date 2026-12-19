import test from "node:test";
import { iikoAttendanceToTimesheet } from "@/lib/supply/iiko-attendance";
import assert from "node:assert/strict";
import { due, filters, matchesHours, matchesStore, range, schedule, disabled } from "./options";
import { withDirectory } from "./directory";
import type { IikoSession } from "@/lib/supply/iiko";
import { fingerprint, shiftKey } from "./history.server";

test("inclusive presets, leap year and validated periods", () => {
  assert.deepEqual(range("2024-03-01", "yesterday"), { from: "2024-02-29", to: "2024-02-29" });
  assert.equal(range("2026-01-02", "week").from, "2025-12-27");
  assert.equal(range("2026-12-19", "month").from, "2026-12-01");
  const f = { feed: "invoices", from: "2026-01-01", to: "2026-03-03" };
  assert.ok(filters.safeParse(f).success);
  for (const to of ["2026-03-04", "2026-02-29", "2025-12-31"]) assert.ok(!filters.safeParse({ ...f, to }).success);
});
test("multiple site and store choices intersect, empty selection means all", () => {
  const f = filters.parse({
    feed: "writeoffs",
    ...range("2026-12-19", "today"),
    points: ["A", "B"],
    stores: ["1", "2"],
  });
  assert.ok(matchesStore(f, "2", "B"));
  assert.ok(!matchesStore(f, null, "B"));
  assert.ok(!matchesStore(f, "2", "C"));
  assert.ok(matchesStore({ ...f, points: [], stores: [] }, null, null));
});
test("open, closed and unusual shifts", () => {
  assert.ok(matchesHours(null, "open"));
  assert.ok(!matchesHours(null, "closed"));
  assert.ok(matchesHours(13, "anomaly"));
  assert.ok(!matchesHours(12, "anomaly"));
  assert.ok(matchesHours(12, "closed"));
});
test("schedule requires explicit opt in and limits frequency", () => {
  assert.ok(schedule.safeParse(disabled).success);
  assert.ok(!schedule.safeParse({ ...disabled, staff: 1 }).success);
  assert.ok(!due(0, undefined, 1234));
  assert.ok(!due(30, 100, 1800099));
  assert.ok(due(30, 100, 1800100));
});
test("batch fingerprints ignore ordering, but detect subsequent edits", () => {
  const a = { id: "a", hours: 1 },
    b = { id: "b", hours: 2 };
  assert.equal(fingerprint([a, b]), fingerprint([b, a]));
  assert.notEqual(fingerprint([a, b]), fingerprint([a, { ...b, hours: 3 }]));
  const s = { organizationId: "org", source: "timesheet", hours: 1, userId: "u", buildingId: null, date: new Date() };
  assert.notEqual(shiftKey(s), shiftKey({ ...s, buildingId: "null" }));
});
test("directory cache is scoped by tenant and connection; live events bypass cache", async () => {
  let count = 0;
  const source = { products: async () => [++count], attendance: async () => [++count] } as unknown as IikoSession;
  const session = withDirectory(source, "one", "connection");
  assert.deepEqual(await session.products(), await session.products());
  assert.equal(count, 1);
  await withDirectory(source, "two", "connection").products();
  await withDirectory(source, "one", "changed").products();
  await withDirectory(source, "one", "connection", true).products();
  await session.attendance("a", "b");
  await session.attendance("a", "b");
  assert.equal(count, 6);
});

test("two people with the same name keep separate shifts and stable references",()=>{
  const employees=["one","two"].map(id=>({id,name:"Smith John",mainRoleId:null,mainRoleCode:null,phone:null,hireDate:null,notStaff:false,deleted:false}));
  const attendances=employees.map(({id})=>({id,employeeId:id,dateFrom:"2026-12-01T10:00:00",dateTo:"2026-12-01T17:00:00",roleId:null,departmentId:null,departmentName:null,type:null}));
  const parsed=iikoAttendanceToTimesheet({from:"2026-12-01",to:"2026-12-01",attendances,employees,roles:[],departments:[]});
  assert.deepEqual(parsed.months[0].rows.map(r=>[r.employeeRef,r.days["1"]]),[["iiko:one",7],["iiko:two",7]]);
});
