import { db } from "@/lib/db";
import {
  parseGglAutomationRuns,
  parseGglAutomationSettings,
  type GglAutomationId,
  type GglAutomationRun,
  type GglAutomationRuns,
  type GglAutomationSettings,
} from "@/lib/seo/gogetlinks-automation";

export const GGL_AUTOMATION_SETTINGS_KEY = "ggl:automation";
export const GGL_AUTOMATION_RUNS_KEY = "ggl:automation:runs";

type SettingClient = Pick<typeof db, "platformSetting">;

export async function readGglAutomationSettings(client: SettingClient = db): Promise<GglAutomationSettings> {
  const row = await client.platformSetting.findUnique({ where: { key: GGL_AUTOMATION_SETTINGS_KEY } });
  return parseGglAutomationSettings(row?.value);
}

export async function writeGglAutomationSettings(settings: GglAutomationSettings, client: SettingClient = db): Promise<void> {
  const value = JSON.stringify(settings);
  await client.platformSetting.upsert({
    where: { key: GGL_AUTOMATION_SETTINGS_KEY },
    create: { key: GGL_AUTOMATION_SETTINGS_KEY, value },
    update: { value },
  });
}

export async function readGglAutomationRuns(client: SettingClient = db): Promise<GglAutomationRuns> {
  const row = await client.platformSetting.findUnique({ where: { key: GGL_AUTOMATION_RUNS_KEY } });
  return parseGglAutomationRuns(row?.value);
}

/** Merges this pass's step results into the stored history (steps that did not run keep their last result). */
export async function recordGglAutomationRuns(
  passAt: Date,
  steps: Partial<Record<GglAutomationId, GglAutomationRun>>,
  client: SettingClient = db,
): Promise<void> {
  const previous = await readGglAutomationRuns(client);
  const value = JSON.stringify({ lastPassAt: passAt.toISOString(), steps: { ...previous.steps, ...steps } });
  await client.platformSetting.upsert({
    where: { key: GGL_AUTOMATION_RUNS_KEY },
    create: { key: GGL_AUTOMATION_RUNS_KEY, value },
    update: { value },
  });
}
