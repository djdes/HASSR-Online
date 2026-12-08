"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import Link from "next/link";
import { MapPin, Plus, Store, X } from "lucide-react";
import { SearchPickDialog } from "@/components/ui/search-pick-dialog";
import { OwnJournalDialogs, useOwnJournalEntry, type OwnJournalPoint } from "@/components/own-journals/own-journal-entry";

export type PointJournalsCard = {
  /** Точка; null — набор всей компании (журналы не делятся по точкам). */
  id: string | null;
  name: string;
  address: string | null;
  enabledCodes: string[];
};

/** Свои журналы организации (конструктор, 2026-12-07) для карточек точек. */
export type PointOwnJournals = {
  /** `buildingIds` пуст — журнал ведут на всех точках. */
  journals: { id: string; title: string; buildingIds: string[] }[];
  /** Тариф даёт свои журналы; нет — «Создать» открывает окно тарифа. */
  unlocked: boolean;
  /** Точки для мастера создания. */
  points: OwnJournalPoint[];
};

const OWN_NEW = "own:new";
const OWN_PREFIX = "own:";

/**
 * Карточки «Журналы точек»: журналы набора каждой точки, «×» — убрать
 * (с «Вернуть» в уведомлении), «Добавить журнал» — выбор из невключённых.
 * Сохранение сразу (`POST /api/journals/points`), правка меняет только
 * свою точку.
 */
export function PointJournalsClient({
  cards,
  journals,
  perPoint,
  own,
}: {
  cards: PointJournalsCard[];
  journals: { code: string; name: string }[];
  perPoint: boolean;
  own: PointOwnJournals;
}) {
  const t = useTranslations("pointJournals");
  const tOwn = useTranslations("ownJournals");
  const router = useRouter();
  const ownEntry = useOwnJournalEntry(own.unlocked);
  const [ownPointId, setOwnPointId] = useState<string | null>(null);
  const [ownPlaces, setOwnPlaces] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(own.journals.map((journal) => [journal.id, journal.buildingIds])),
  );
  const ownOn = (card: PointJournalsCard) =>
    own.journals.filter((journal) => {
      const places = ownPlaces[journal.id] ?? journal.buildingIds;
      return card.id === null || places.length === 0 || places.includes(card.id);
    });
  const [enabled, setEnabled] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(cards.map((card) => [card.id ?? "", card.enabledCodes])),
  );
  const [picking, setPicking] = useState<PointJournalsCard | null>(null);
  const [busy, setBusy] = useState(false);
  const nameOf = new Map(journals.map((journal) => [journal.code, journal.name]));

  async function apply(card: PointJournalsCard, code: string, on: boolean): Promise<boolean> {
    const key = card.id ?? "";
    const before = enabled[key] ?? [];
    const order = journals.map((journal) => journal.code);
    const next = on
      ? order.filter((entry) => entry === code || before.includes(entry))
      : before.filter((entry) => entry !== code);
    setEnabled((current) => ({ ...current, [key]: next }));
    setBusy(true);
    try {
      const response = await fetch("/api/journals/points", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buildingId: card.id, code, enabled: on }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || t("failed"));
      }
      router.refresh();
      return true;
    } catch (error) {
      setEnabled((current) => ({ ...current, [key]: before }));
      toast.error(error instanceof Error && error.message ? error.message : t("failed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Свой журнал: добавить точке или убрать с неё; точки журнала отдаёт сервер. */
  async function applyOwn(card: PointJournalsCard, journalId: string, on: boolean): Promise<boolean> {
    if (card.id === null) return false;
    setBusy(true);
    try {
      const response = await fetch(`/api/journals/own/${journalId}/points`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buildingId: card.id, enabled: on }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string; buildingIds?: string[] } | null;
      if (response.status === 402) {
        setPicking(null);
        ownEntry.lock();
        return false;
      }
      if (!response.ok || !data?.buildingIds) throw new Error(data?.error || t("failed"));
      const places = data.buildingIds;
      setOwnPlaces((current) => ({ ...current, [journalId]: places }));
      router.refresh();
      return true;
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t("failed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function removeOwn(card: PointJournalsCard, journal: { id: string; title: string }) {
    if (!(await applyOwn(card, journal.id, false))) return;
    toast.success(t("removed", { name: journal.title }), {
      action: { label: t("undo"), onClick: () => void applyOwn(card, journal.id, true) },
    });
  }

  async function remove(card: PointJournalsCard, code: string) {
    const name = nameOf.get(code) ?? code;
    if (!(await apply(card, code, false))) return;
    toast.success(t("removed", { name }), {
      action: { label: t("undo"), onClick: () => void apply(card, code, true) },
    });
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" data-point-journals>
      {cards.map((card) => {
        const codes = enabled[card.id ?? ""] ?? [];
        const ownHere = ownOn(card);
        return (
          <section
            key={card.id ?? "all"}
            data-point-journals-card={card.id ?? "all"}
            className="flex flex-col rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] md:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
                  <Store className="size-5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold leading-tight text-[#0b1024]">{card.name}</h2>
                  {card.address ? (
                    <p className="mt-0.5 flex items-center gap-1 text-[12.5px] text-[#6f7282]">
                      <MapPin className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{card.address}</span>
                    </p>
                  ) : null}
                  <p className="mt-1 text-[13px] font-medium text-[#3848c7] tabular-nums">
                    {t("inWork", { count: codes.length + ownHere.length })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPicking(card)}
                data-point-journals-add
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
              >
                <Plus className="size-4" aria-hidden />
                {t("add")}
              </button>
            </div>
            {codes.length + ownHere.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-4 py-6 text-center text-[13.5px] text-[#6f7282]">
                {t("empty")}
              </div>
            ) : (
              <ul className="mt-4 flex flex-wrap gap-2">
                {codes.map((code) => {
                  const name = nameOf.get(code) ?? code;
                  return (
                    <li
                      key={code}
                      data-point-journal={code}
                      className="inline-flex max-w-full items-center gap-1 rounded-2xl border border-[#ececf4] bg-[#fafbff] py-1 pr-1 pl-3 text-[13.5px] text-[#0b1024]"
                    >
                      <span className="min-w-0 truncate">{name}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void remove(card, code)}
                        aria-label={t("removeAria", { name, point: card.name })}
                        title={t("removeAria", { name, point: card.name })}
                        className="flex size-7 shrink-0 items-center justify-center rounded-full text-[#9b9fb3] transition-colors duration-150 hover:bg-[#fff4f2] hover:text-[#a13a32] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </li>
                  );
                })}
                {ownHere.map((journal) => (
                  <li
                    key={journal.id}
                    data-point-own-journal={journal.id}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-2xl bg-[var(--app-veil)] py-1 pr-1 pl-3 text-[13.5px] text-[#0b1024]"
                  >
                    <Link
                      href={`/journals/own/${journal.id}`}
                      className="min-w-0 truncate underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                    >
                      {journal.title}
                    </Link>
                    <span className="shrink-0 text-[11.5px] font-medium text-[#6f7282]">{tOwn("mark")}</span>
                    {card.id === null ? (
                      <span className="w-2" aria-hidden />
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void removeOwn(card, journal)}
                        aria-label={t("removeAria", { name: journal.title, point: card.name })}
                        title={t("removeAria", { name: journal.title, point: card.name })}
                        className="flex size-7 shrink-0 items-center justify-center rounded-full text-[#9b9fb3] transition-colors duration-150 hover:bg-[#fff4f2] hover:text-[#a13a32] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      <SearchPickDialog
        // Новая точка — новое окно: поиск не тянется от прошлой точки.
        key={picking ? (picking.id ?? "all") : "closed"}
        open={picking !== null}
        onOpenChange={(open) => {
          if (!open) setPicking(null);
        }}
        title={picking ? (perPoint ? t("pickTitle", { point: picking.name }) : t("add")) : ""}
        description={perPoint ? t("pickDescription") : t("pickDescriptionShared")}
        searchPlaceholder={t("search")}
        emptyText={t("nothing")}
        notFoundText={t("notFound")}
        busy={busy}
        testId="point-journals"
        groups={[
          {
            // Свои журналы — первой группой: «Создать» и те, что на этой точке не ведут.
            label: tOwn("pick.group"),
            items: picking
              ? [
                  { id: OWN_NEW, label: tOwn("create"), hint: own.unlocked ? tOwn("pick.createHint") : tOwn("pick.createLocked") },
                  ...own.journals
                    .filter((journal) => !ownOn(picking).some((entry) => entry.id === journal.id))
                    .map((journal) => ({ id: `${OWN_PREFIX}${journal.id}`, label: journal.title, hint: tOwn("mark") })),
                ]
              : [],
          },
          {
            label: tOwn("pick.standard"),
            items: picking
              ? journals
                  .filter((journal) => !(enabled[picking.id ?? ""] ?? []).includes(journal.code))
                  .map((journal) => ({ id: journal.code, label: journal.name }))
              : [],
          },
        ]}
        onPick={async (code) => {
          if (!picking) return;
          const card = picking;
          if (code === OWN_NEW) {
            setOwnPointId(card.id);
            setPicking(null);
            ownEntry.start();
            return;
          }
          if (code.startsWith(OWN_PREFIX)) {
            const journal = own.journals.find((entry) => `${OWN_PREFIX}${entry.id}` === code);
            if (journal && (await applyOwn(card, journal.id, true))) {
              setPicking(null);
              toast.success(t("added", { name: journal.title }));
            }
            return;
          }
          if (await apply(card, code, true)) {
            setPicking(null);
            toast.success(t("added", { name: nameOf.get(code) ?? code }));
          }
        }}
      />
      <OwnJournalDialogs state={ownEntry.state} onClose={ownEntry.close} onLocked={ownEntry.lock} points={own.points} pointId={ownPointId} />
    </div>
  );
}
