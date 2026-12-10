import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasTemperatureSensor } from "@/lib/equipment-sensor";

test("a sensor counts from Smart Life, Tuya or a temperature mapping", () => {
  assert.equal(hasTemperatureSensor({}), false);
  assert.equal(hasTemperatureSensor({ smartLifeBinding: { id: "b" } }), true);
  assert.equal(hasTemperatureSensor({ tuyaDeviceId: "dev-1" }), true);
  assert.equal(hasTemperatureSensor({ tuyaDeviceId: "  " }), false);
  assert.equal(hasTemperatureSensor({ sensorMappings: [{ readingType: "humidity" }] }), false);
  assert.equal(hasTemperatureSensor({ sensorMappings: [{ readingType: "temperature" }] }), true);
});

test("object page and «Оборудование» mark sensors with the same rule", () => {
  for (const file of ["src/app/(dashboard)/settings/buildings/[id]/page.tsx", "src/app/(dashboard)/settings/equipment/page.tsx"]) {
    const source = readFileSync(join(process.cwd(), file), "utf8");
    assert.match(source, /sensorConnected: hasTemperatureSensor\(item\)/, file);
    assert.doesNotMatch(source, /sensorConnected: !!item\.smartLifeBinding/, file);
  }
});
