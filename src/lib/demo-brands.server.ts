import { readFile } from "node:fs/promises";
import path from "node:path";

import { db } from "@/lib/db";
import { demoBrandAssetPaths, demoBrandScenario, type DemoBrand } from "@/lib/demo-brands";
import { seedDemoOrganizationData } from "@/lib/demo-organization";
import { withDefaultOffCodes } from "@/lib/health-check-default-off";
import { ALL_JOURNAL_CODES } from "@/lib/onboarding-presets";
import { prepareOrgLogo } from "@/lib/org-logo-file";
import { setOrgLogo } from "@/lib/org-logo";
import { setOrgQrIcon } from "@/lib/org-qr-icon";
import type { RootAccountInput } from "@/lib/root-account";
import {
  countOrganization,
  createRootAccount,
  createRootOrganizationForOwner,
  type RootAccountCounts,
} from "@/lib/root-account.server";

/**
 * Создание демо-бренда (`demo-brands.ts`) — организация «под ключ» для
 * показов: новый аккаунт или ещё одна организация существующего владельца,
 * затем фирменный стиль, должности, два объекта и журналы за два месяца.
 */

/** Ничего лишнего: должности, помещения и документы заводит заселение бренда. */
const DEMO_BRAND_PRESETS: RootAccountInput["presets"] = {
  journals: true,
  positions: false,
  premises: false,
  autoDocuments: false,
  sampleStaff: false,
  demoHistory: false,
};

/** Журналы, документы которых ночной cron дальше заводит сам (ежедневные). */
const DAILY_CODES = new Set([
  "hygiene",
  "cleaning",
  "general_cleaning",
  "cleaning_ventilation_checklist",
  "uv_lamp_runtime",
  "disinfectant_usage",
  "climate_control",
  "cold_equipment_control",
  "intensive_cooling",
  "fryer_oil",
]);

export type DemoBrandOwner =
  | { kind: "new"; email: string; password: string; ownerName: string }
  | { kind: "existing"; ownerUserId: string }
  /** Владелец, который уже есть на платформе, — по почте входа. */
  | { kind: "email"; email: string };

export class DemoBrandOwnerNotFound extends Error {
  constructor() {
    super("ownerNotFound");
  }
}

/** id владельца аккаунта по почте; не нашёлся (или не владелец) — ошибка. */
async function ownerIdByEmail(email: string): Promise<string> {
  const user = await db.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, isRoot: false, archivedAt: null, ownedAccount: { isNot: null } },
    select: { id: true },
  });
  if (!user) throw new DemoBrandOwnerNotFound();
  return user.id;
}

export type DemoBrandResult = {
  organizationId: string;
  userId: string;
  counts: RootAccountCounts;
  failed: string[];
};

/** «Оплачен до» через год, день по МСК — ключ YYYY-MM-DD для rootPlanSchema. */
function paidUntilKey(now: Date): string {
  const next = new Date(now.getTime() + 3 * 3_600_000);
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next.toISOString().slice(0, 10);
}

async function readBrandAsset(publicPath: string): Promise<Uint8Array> {
  const file = path.join(process.cwd(), "public", ...publicPath.split("/").filter(Boolean));
  return new Uint8Array(await readFile(file));
}

/** Логотип в кабинет и PDF, знак — в центр QR, цвета бренда, акцент в кабинете. */
export async function applyDemoBrandStyle(organizationId: string, brand: DemoBrand): Promise<void> {
  const assets = demoBrandAssetPaths(brand.slug);
  const logo = prepareOrgLogo(await readBrandAsset(assets.logo), "image/svg+xml");
  if (!logo.ok) throw new Error(`logo: ${logo.error}`);
  await setOrgLogo(organizationId, logo);
  const mark = prepareOrgLogo(await readBrandAsset(assets.mark), "image/svg+xml");
  if (!mark.ok) throw new Error(`mark: ${mark.error}`);
  await setOrgQrIcon(organizationId, mark);
  await db.organization.update({
    where: { id: organizationId },
    data: {
      brandColor: brand.colors.primary,
      brandColor2: brand.colors.accent,
      brandColor3: brand.colors.light,
      brandCabinet: true,
    },
  });
}

export async function createDemoBrandOrganization(
  brand: DemoBrand,
  owner: DemoBrandOwner,
  now: Date = new Date(),
): Promise<DemoBrandResult> {
  if (owner.kind === "email") owner = { kind: "existing", ownerUserId: await ownerIdByEmail(owner.email) };
  const created =
    owner.kind === "new"
      ? await createRootAccount(
          {
            organizationName: brand.name,
            email: owner.email,
            ownerName: owner.ownerName,
            phone: null,
            password: owner.password,
            mustChangePassword: false,
            inn: null,
            spheres: [brand.sphere],
            presets: DEMO_BRAND_PRESETS,
            excludedPositions: [],
            // Старший тариф на год: в демо доступно всё, объектов — с запасом на все бренды.
            plan: { tier: "vip", cycle: "year", points: 16, paidUntil: paidUntilKey(now) },
          },
          now,
        )
      : await createRootOrganizationForOwner(
          {
            ownerUserId: owner.ownerUserId,
            organizationName: brand.name,
            inn: null,
            spheres: [brand.sphere],
            presets: DEMO_BRAND_PRESETS,
            excludedPositions: [],
          },
          now,
        );
  const organizationId = created.organizationId;
  const failed = [...created.failed];

  // Набор журналов — ровно журналы бренда: включены и заполнены одни и те же.
  const enabled = new Set(brand.codes);
  await db.organization.update({
    where: { id: organizationId },
    data: {
      disabledJournalCodes: withDefaultOffCodes(ALL_JOURNAL_CODES.filter((code) => !enabled.has(code))) as never,
      autoJournalCodes: brand.codes.filter((code) => DAILY_CODES.has(code)) as never,
    },
  });

  let entries = 0;
  try {
    const seeded = await seedDemoOrganizationData({
      organizationId,
      sphere: brand.sphere,
      createdById: created.userId,
      scenario: demoBrandScenario(brand, now),
    });
    entries = seeded.entriesCreated;
  } catch (error) {
    console.error(`[demo-brand] seed ${brand.slug} failed for ${organizationId}`, error);
    failed.push("demoHistory");
  }

  try {
    await applyDemoBrandStyle(organizationId, brand);
  } catch (error) {
    console.error(`[demo-brand] style ${brand.slug} failed for ${organizationId}`, error);
    failed.push("brand");
  }

  return {
    organizationId,
    userId: created.userId,
    counts: await countOrganization(organizationId, created.userId, entries),
    failed,
  };
}
