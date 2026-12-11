import assert from "node:assert/strict";
import test from "node:test";

import {
  buildFinishedOutputs,
  FINISHED_OUTPUT_DAYS,
  matchesFinishedOutputQuery,
} from "@/lib/finished-outputs";

const NOW = new Date("2026-12-11T10:00:00Z");

function doc(id: string, rows: Record<string, unknown>[]) {
  return { id, config: { rows } };
}

test("finished outputs: released rows of the last days, latest first", () => {
  const outputs = buildFinishedOutputs({
    now: NOW,
    documents: [
      doc("d1", [
        { id: "r1", productName: "Пельмени домашние", productionDateTime: "2026-12-10T09:30", portionWeight: "250", releaseAllowed: "yes" },
        { id: "r2", productName: "Котлета по-киевски", productionDateTime: "2026-12-11T08:15", releaseAllowed: "yes" },
        { id: "r3", productName: "Суп забракованный", productionDateTime: "2026-12-11T08:00", releaseAllowed: "no" },
        { id: "r4", productName: "Старый салат", productionDateTime: "2026-11-01T08:00", releaseAllowed: "yes" },
        { id: "r5", productName: "   ", productionDateTime: "2026-12-11T08:00", releaseAllowed: "yes" },
      ]),
    ],
  });

  assert.deepEqual(
    outputs.map((output) => output.productName),
    ["Котлета по-киевски", "Пельмени домашние"]
  );
  assert.deepEqual(outputs[1], {
    key: "d1:r1",
    productName: "Пельмени домашние",
    madeAt: "2026-12-10",
    madeTime: "09:30",
    portionWeight: "250",
  });
});

test("finished outputs: one line per name, the freshest one wins", () => {
  const outputs = buildFinishedOutputs({
    now: NOW,
    documents: [
      doc("old", [{ id: "a", productName: "Борщ", productionDateTime: "2026-12-05T12:00" }]),
      doc("new", [{ id: "b", productName: "борщ", productionDateTime: "2026-12-09T12:00" }]),
    ],
  });
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].key, "new:b");
});

test("finished outputs: rows without a date stay, after dated ones", () => {
  const outputs = buildFinishedOutputs({
    now: NOW,
    documents: [
      doc("d", [
        { id: "x", productName: "Без даты", productionDateTime: "" },
        { id: "y", productName: "С датой", productionDateTime: "10.12.2026 10:00" },
      ]),
    ],
  });
  assert.deepEqual(outputs.map((output) => output.productName), ["С датой", "Без даты"]);
  assert.equal(outputs[0].madeAt, "2026-12-10");
  assert.equal(outputs[0].madeTime, "10:00");
});

test("finished outputs: window boundary and broken configs", () => {
  const edge = new Date(NOW.getTime() - FINISHED_OUTPUT_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const outputs = buildFinishedOutputs({
    now: NOW,
    documents: [
      doc("d", [{ id: "e", productName: "На границе", productionDateTime: `${edge}T00:00` }]),
      { id: "broken", config: null },
      { id: "broken2", config: { rows: "nope" } },
    ],
  });
  assert.deepEqual(outputs.map((output) => output.productName), ["На границе"]);
});

test("finished outputs: search by name, case-insensitive", () => {
  const [output] = buildFinishedOutputs({
    now: NOW,
    documents: [doc("d", [{ id: "r", productName: "Пельмени домашние", productionDateTime: "2026-12-10" }])],
  });
  assert.equal(matchesFinishedOutputQuery(output, "пельм"), true);
  assert.equal(matchesFinishedOutputQuery(output, "  "), true);
  assert.equal(matchesFinishedOutputQuery(output, "котлета"), false);
});
