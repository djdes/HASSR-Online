import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  DEMO_BRANDS,
  demoBrandCards,
  demoBrandHistoryFrom,
  demoBrandRequestSchema,
  demoBrandScenario,
  getDemoBrand,
} from "@/lib/demo-brands";
import { buildDemoJournalSeed, type DemoJournalContext, type DemoStaff } from "@/lib/demo-organization-journals";
import { ALL_JOURNAL_CODES } from "@/lib/onboarding-presets";
import { ORG_SPHERES } from "@/lib/org-profile";

/** Журналы, которые заполняет сам seedDemoOrganizationData (switch в demo-organization.ts). */
const SEEDED_IN_ORGANIZATION = new Set([
  "hygiene",
  "health_check",
  "cold_equipment_control",
  "climate_control",
  "fryer_oil",
  "cleaning_ventilation_checklist",
  "uv_lamp_runtime",
  "cleaning",
  "intensive_cooling",
  "general_cleaning",
  "disinfectant_usage",
]);

const TODAY = "2026-12-14";
const NOW_MINUTES = 13 * 60;

function contextFor(slug: string, windowKeys: string[]): DemoJournalContext {
  const brand = getDemoBrand(slug)!;
  const scenario = demoBrandScenario(brand, new Date(`${TODAY}T10:00:00Z`));
  const people: DemoStaff[] = scenario.roster.people.map((person, index) => ({ ...person, id: `u${index}` }));
  const byDuty = (duty: string) => people.find((p) => p.duty === duty);
  const manager = people.find((p) => p.role === "manager")!;
  const technologist = byDuty("technologist") ?? people.find((p) => p.role === "head_chef") ?? manager;
  return {
    documentId: "doc",
    rawConfig: {},
    docDateFrom: new Date(`${windowKeys[0]}T00:00:00Z`),
    windowKeys,
    todayKey: windowKeys[windowKeys.length - 1],
    ago: (k) => windowKeys[windowKeys.length - 1 - k],
    happened: (dateKey, timeHm) => {
      if (dateKey < TODAY) return true;
      if (dateKey > TODAY) return false;
      if (!timeHm) return true;
      const [h, m] = timeHm.split(":").map(Number);
      return h * 60 + (m || 0) <= NOW_MINUTES;
    },
    people,
    manager,
    technologist,
    chef: byDuty("chef") ?? technologist,
    cleaner: byDuty("cleaner") ?? people[people.length - 1],
    cook: byDuty("cook") ?? people[1],
    storekeeper: byDuty("storekeeper") ?? technologist,
    dishwasher: byDuty("dishwasher") ?? people[people.length - 1],
    roster: scenario.roster,
    organizationName: brand.name,
  };
}

function daysUntil(from: string, to: string): string[] {
  const keys: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    keys.push(d.toISOString().slice(0, 10));
  }
  return keys;
}

describe("демо-бренды", () => {
  it("восемь брендов владельца, у каждого своя сфера платформы и логотип в public", () => {
    assert.deepEqual(
      DEMO_BRANDS.map((brand) => brand.name),
      [
        "Ваша столовая",
        "Ваш ресторан",
        "Ваш кафе-бар",
        "Ваша фабрика-кухня",
        "Ваш Спа комплекс",
        "Ваш Парк-отель",
        "Ваш медицинский центр",
        "Ваш салон красоты",
      ],
    );
    const spheres = new Set<string>(ORG_SPHERES.map((sphere) => sphere.value));
    for (const card of demoBrandCards()) {
      const brand = getDemoBrand(card.slug)!;
      assert.ok(spheres.has(brand.sphere), `${card.slug}: сфера ${brand.sphere}`);
      for (const file of ["logo.svg", "znak.svg"]) {
        const full = path.join(process.cwd(), "public", "demo-brands", card.slug, file);
        assert.ok(existsSync(full), `${card.slug}/${file}`);
        const svg = readFileSync(full, "utf8");
        assert.ok(!svg.includes("<text"), `${card.slug}/${file}: текст в кривых`);
        assert.ok(svg.length < 500 * 1024, "логотип меньше 500 КБ");
      }
      for (const color of Object.values(brand.colors)) assert.match(color, /^#[0-9A-F]{6}$/i);
    }
  });

  it("каждый журнал бренда существует на платформе и умеет заполняться", () => {
    const known = new Set(ALL_JOURNAL_CODES);
    const window = daysUntil("2026-11-01", "2026-11-30");
    for (const brand of DEMO_BRANDS) {
      const ctx = contextFor(brand.slug, window);
      for (const code of brand.codes) {
        assert.ok(known.has(code), `${brand.slug}: нет журнала ${code}`);
        if (SEEDED_IN_ORGANIZATION.has(code)) continue;
        assert.ok(buildDemoJournalSeed(code, ctx), `${brand.slug}: журнал ${code} остался бы пустым`);
      }
      assert.equal(new Set(brand.codes).size, brand.codes.length, `${brand.slug}: дубли журналов`);
    }
  });

  it("команда: должности из списка бренда, доступ — к журналам бренда, ответственные реестров существуют", () => {
    for (const brand of DEMO_BRANDS) {
      const positions = new Set(brand.positions.map((position) => position.name));
      const scenario = demoBrandScenario(brand, new Date());
      assert.equal(brand.people.filter((p) => p.role === "manager").length, 1, `${brand.slug}: один руководитель`);
      assert.ok(brand.people.some((p) => p.duty === "cleaner"), `${brand.slug}: кто убирает`);
      for (const person of brand.people) assert.ok(positions.has(person.position), `${brand.slug}: ${person.position}`);
      for (const position of scenario.positions) {
        assert.ok(position.journalCodes.length > 0, `${brand.slug}: ${position.name} без журналов`);
        for (const code of position.journalCodes) assert.ok(brand.codes.includes(code), `${brand.slug}: ${position.name} → ${code}`);
      }
      for (const [code, position] of Object.entries(brand.registers?.responsibles ?? {})) {
        assert.ok(brand.codes.includes(code), `${brand.slug}: реестр ${code} не включён`);
        assert.ok(brand.people.some((p) => p.position === position), `${brand.slug}: ведущий ${code} — ${position}`);
      }
      const phones = brand.people.map((p) => p.phone);
      assert.equal(new Set(phones).size, phones.length, `${brand.slug}: телефоны не повторяются`);
    }
  });

  it("два объекта со своими помещениями; цехи с оборудованием у общепита", () => {
    for (const brand of DEMO_BRANDS) {
      assert.equal(brand.buildings.length, 2, brand.slug);
      for (const building of brand.buildings) {
        assert.ok(building.rooms.length >= 3, `${brand.slug}: ${building.name}`);
        assert.ok(building.address.length > 5, `${brand.slug}: адрес ${building.name}`);
      }
      if (brand.codes.includes("cold_equipment_control")) {
        const fridges = brand.buildings.flatMap((b) => b.areas.flatMap((a) => a.equipment));
        assert.ok(fridges.length >= 3, `${brand.slug}: холодильники для журнала`);
      }
    }
  });

  it("история — с 1-го числа позапрошлого месяца", () => {
    assert.equal(demoBrandHistoryFrom(new Date("2026-12-14T10:00:00Z")).toISOString().slice(0, 10), "2026-10-01");
    assert.equal(demoBrandHistoryFrom(new Date("2027-01-03T10:00:00Z")).toISOString().slice(0, 10), "2026-11-01");
  });

  it("реестры (стерилизация, отходы Б, бассейн, пробы) не пишут будущим числом и временем", () => {
    const window = daysUntil("2026-12-01", TODAY);
    for (const [slug, code] of [
      ["salon-krasoty", "instrument_sterilization"],
      ["medcentr", "medical_waste_b"],
      ["medcentr", "daily_samples"],
      ["medcentr", "vitaminization"],
      ["spa", "pool_water_control"],
      ["fabrika-kuhnya", "transport_temperature"],
    ] as const) {
      const seed = buildDemoJournalSeed(code, contextFor(slug, window));
      const rows = (seed?.config as { rows: Array<{ values: Record<string, string> }> }).rows;
      assert.ok(rows.length > 10, `${slug}/${code}: строки есть`);
      for (const row of rows) {
        assert.ok(row.values.date <= TODAY, `${slug}/${code}: дата ${row.values.date}`);
        const time = row.values.time || row.values.takenAt || row.values.addedAt;
        if (row.values.date === TODAY && time) {
          const [h, m] = time.split(":").map(Number);
          assert.ok(h * 60 + m <= NOW_MINUTES, `${slug}/${code}: сегодня в ${time}`);
        }
        assert.ok(row.values.responsible, `${slug}/${code}: ответственный`);
      }
    }
  });

  it("запрос: новый аккаунт, существующий владелец по id или по почте; чужой бренд — отказ", () => {
    assert.equal(demoBrandRequestSchema.safeParse({ slug: "spa", owner: { kind: "new", email: "a@b.ru", ownerName: "Иван", password: "12345678" } }).success, true);
    assert.equal(demoBrandRequestSchema.safeParse({ slug: "spa", owner: { kind: "existing", ownerUserId: "u1" } }).success, true);
    assert.equal(demoBrandRequestSchema.safeParse({ slug: "spa", owner: { kind: "email", email: "a@b.ru" } }).success, true);
    assert.equal(demoBrandRequestSchema.safeParse({ slug: "pizzeria", owner: { kind: "existing", ownerUserId: "u1" } }).success, false);
    assert.equal(demoBrandRequestSchema.safeParse({ slug: "spa", owner: { kind: "new", email: "a@b.ru", ownerName: "Иван", password: "123" } }).success, false);
  });
});
