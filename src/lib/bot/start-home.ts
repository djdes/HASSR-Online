import { buildMiniObligationEntryUrl } from "@/lib/journal-obligation-links";
import {
  getManagerObligationSummary,
  listOpenJournalObligationsForUser,
  syncDailyJournalObligationsForOrganization,
  syncDailyJournalObligationsForUser,
  type OpenJournalObligation,
} from "@/lib/journal-obligations";
import { scopedManagerObligationSummary } from "@/lib/bot/scoped-obligation-summary";
import { loadManagerPointScope, type WorkerPointScope } from "@/lib/worker-point-scope";
import { getManagerScope, canAssignJournal, type ManagerScope } from "@/lib/manager-scope";
import { botRightsFor } from "@/lib/bot/manager-command-access";
import { resolveLinkedTelegramUser } from "@/lib/bot/linked-user";
import { resolveLocale, type Locale } from "@/i18n/locales";

/** Человек из привязанного чата (`resolveLinkedTelegramUser`). */
type StartHomeUser = {
  id: string;
  name: string;
  role: string;
  isRoot: boolean;
  organizationId: string;
  permissionPreset?: string | null;
  locale?: string | null;
  organization?: { locale?: string | null; presetCapabilitiesJson?: unknown } | null;
};

type ManagerSummary = Awaited<
  ReturnType<typeof getManagerObligationSummary>
>;

type StartHomeDeps = {
  findLinkedUserByChatId: (
    chatId: string
  ) => Promise<StartHomeUser | null>;
  syncDailyJournalObligationsForUser: typeof syncDailyJournalObligationsForUser;
  listOpenJournalObligationsForUser: typeof listOpenJournalObligationsForUser;
  syncDailyJournalObligationsForOrganization: typeof syncDailyJournalObligationsForOrganization;
  getManagerObligationSummary: typeof getManagerObligationSummary;
  getManagerScope: (managerId: string, organizationId: string) => Promise<ManagerScope | null>;
  /** Точки, которые руководитель видит; null — вся организация. */
  getManagerPointScope: (organizationId: string, userId: string) => Promise<WorkerPointScope>;
  scopedManagerObligationSummary: typeof scopedManagerObligationSummary;
};

type StartHomeActor = {
  /** Организация человека — подпись консультанта партнёра в /start. */
  organizationId: string;
  name: string;
  role: string;
  isRoot: boolean;
  locale: Locale;
};

type StartHomeStaffAction = Pick<OpenJournalObligation, "journalCode"> & {
  label: string;
};

export type TelegramStartHome =
  | { kind: "unlinked" }
  | {
      kind: "manager";
      actor: StartHomeActor;
      summary: ManagerSummary;
      buttonUrl: string | null;
    }
  | {
      kind: "staff";
      actor: StartHomeActor;
      nextAction: StartHomeStaffAction | null;
      buttonUrl: string | null;
    }
  | {
      kind: "readonly";
      actor: StartHomeActor;
      buttonUrl: string | null;
    };

function createDefaultDeps(): StartHomeDeps {
  return {
    // Единый поиск бота: действующий и не в архиве.
    findLinkedUserByChatId: (chatId) => resolveLinkedTelegramUser(chatId),
    syncDailyJournalObligationsForUser,
    listOpenJournalObligationsForUser,
    syncDailyJournalObligationsForOrganization,
    getManagerObligationSummary,
    getManagerScope,
    getManagerPointScope: loadManagerPointScope,
    scopedManagerObligationSummary,
  };
}

function resolveDeps(overrides?: Partial<StartHomeDeps>): StartHomeDeps {
  return {
    ...createDefaultDeps(),
    ...overrides,
  };
}

function toActor(user: StartHomeUser): StartHomeActor {
  return {
    organizationId: user.organizationId,
    name: user.name,
    role: user.role,
    isRoot: user.isRoot === true,
    locale: resolveLocale({
      authenticated: true,
      userLocale: user.locale,
      organizationLocale: user.organization?.locale,
    }),
  };
}

function resolveStaffButtonUrl(
  miniAppBaseUrl: string | null,
  nextAction: OpenJournalObligation | null
): string | null {
  if (!miniAppBaseUrl) {
    return null;
  }

  if (!nextAction) {
    return miniAppBaseUrl;
  }

  return buildMiniObligationEntryUrl(miniAppBaseUrl, nextAction.id);
}

export async function loadTelegramStartHome(
  args: { chatId: string; miniAppBaseUrl: string | null },
  overrides?: Partial<StartHomeDeps>
): Promise<TelegramStartHome> {
  const deps = resolveDeps(overrides);
  const user = await deps.findLinkedUserByChatId(args.chatId);
  if (!user) {
    return { kind: "unlinked" };
  }

  const actor = toActor(user);
  const requestNow = new Date();
  // Экран по «Роли» (2026-12-18), как команды бота: руководство, которое ведёт
  // кабинет, — сводка; кто только смотрит — просмотр; остальные — задачи.
  // Не «Права доступа» и не голая роль из базы.
  const rights = botRightsFor(user);

  if (rights.home === "manager") {
    // Sync obligations for the whole org, but don't crash the start reply
    // if sync fails for one user.
    try {
      await deps.syncDailyJournalObligationsForOrganization(
        user.organizationId,
        requestNow
      );
    } catch (syncErr) {
      // Degraded mode: still show the home screen with whatever data we have.
      console.error(
        "[bot:start-home] syncDailyJournalObligationsForOrganization failed:",
        syncErr
      );
    }

    // Руководитель точки — сводка по своим точкам и людям (аудит 2026-11-01).
    const pointScope = await deps.getManagerPointScope(user.organizationId, user.id);
    return {
      kind: "manager",
      actor,
      summary: pointScope
        ? await deps.scopedManagerObligationSummary(user.organizationId, requestNow, pointScope)
        : await deps.getManagerObligationSummary(user.organizationId, requestNow),
      buttonUrl: args.miniAppBaseUrl,
    };
  }

  if (rights.home === "readonly") {
    // «Наблюдатель» и «Контроль-группа» — без задач, только открыть приложение.
    return {
      kind: "readonly",
      actor,
      buttonUrl: args.miniAppBaseUrl,
    };
  }

  try {
    await deps.syncDailyJournalObligationsForUser({
      userId: user.id,
      organizationId: user.organizationId,
      now: requestNow,
    });
  } catch (syncErr) {
    console.error(
      "[bot:start-home] syncDailyJournalObligationsForUser failed:",
      syncErr
    );
  }

  const scope = await deps.getManagerScope(user.id, user.organizationId);

  let obligations = await deps.listOpenJournalObligationsForUser(
    user.id,
    requestNow
  );
  if (scope) {
    obligations = obligations.filter((o) =>
      canAssignJournal(scope, o.journalCode)
    );
  }

  const nextAction = obligations[0] ?? null;

  return {
    kind: "staff",
    actor,
    nextAction: nextAction
      ? {
          label: nextAction.template.name,
          journalCode: nextAction.journalCode,
        }
      : null,
    buttonUrl: resolveStaffButtonUrl(args.miniAppBaseUrl, nextAction),
  };
}
