"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronDown, Plus, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchField } from "@/components/ui/search-field";
import { Switch } from "@/components/ui/switch";
import { NORM_CATALOG, NORM_GROUPS, normMatchesQuery, type NormGroup } from "@/lib/ppk/norm-catalog";
import { linkedJournals } from "@/lib/ppk/norm-journals";
import type { NormsData } from "@/lib/ppk/records";
import { usePpkRecords, type PpkRecordRow } from "@/components/production-control/use-ppk-records";
import {
  PPK_BUTTON_PRIMARY_CLASS,
  PPK_BUTTON_TEXT_CLASS,
  PPK_FIELD_CLASS,
  PPK_ICON_BUTTON_CLASS,
} from "@/components/production-control/ppk-ui";

/** Пределы — те же, что в схеме записи `norms`. */
const CUSTOM_MAX = 50;
const TITLE_MAX = 300;

const EMPTY: NormsData = { selected: [], custom: [] };

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((item) => set.has(item));
}

/**
 * Нормативные документы заведения: отметки каталога и свои документы. Правки
 * копятся в окне до кнопки «Сохранить»; одна запись блока `norms` — создаётся
 * при первом сохранении и дальше обновляется.
 */
export function NormsClient({
  initial,
  journals = [],
}: {
  initial: PpkRecordRow<NormsData>[];
  /** Журналы, включённые у объекта: под документом — ссылки на те, что ведутся по нему. */
  journals?: { code: string; name: string }[];
}) {
  const t = useTranslations("productionControl.norms");
  const { records, create, update } = usePpkRecords<NormsData>("norms", initial);
  const row = records[0] ?? null;
  const saved = row?.data ?? EMPTY;
  const savedCustom = saved.custom.map((item) => item.title);

  const [selected, setSelected] = useState<string[]>(saved.selected);
  const [custom, setCustom] = useState<string[]>(savedCustom);
  const [draft, setDraft] = useState("");
  const addRef = useRef<HTMLButtonElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  // Сначала раскрыты разделы с отмеченными документами (у нового заведения —
  // с рекомендуемыми), остальные свёрнуты: список из 70 строк не листается целиком.
  const [open, setOpen] = useState<Set<NormGroup>>(() => {
    const marked = new Set(saved.selected);
    const pick = (test: (id: string, recommended: boolean) => boolean) =>
      new Set(NORM_CATALOG.filter((doc) => test(doc.id, doc.recommended)).map((doc) => doc.group));
    const withSelected = pick((id) => marked.has(id));
    return withSelected.size > 0 ? withSelected : pick((_, recommended) => recommended);
  });

  const filtering = query.trim() !== "" || onlySelected;
  const visible = useMemo(
    () => NORM_CATALOG.filter((doc) => normMatchesQuery(doc, query) && (!onlySelected || selected.includes(doc.id))),
    [query, onlySelected, selected],
  );

  function toggleGroup(group: NormGroup) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  // Набранный, но не добавленный документ — тоже правка: «Сохранить» доступна,
  // уход из поля добавит его в список (раньше он молча пропадал).
  const dirty =
    !sameSet(selected, saved.selected) ||
    custom.join("\u0000") !== savedCustom.join("\u0000") ||
    draft.trim() !== "";

  function toggle(id: string, on: boolean) {
    setSelected((current) => (on ? [...current.filter((item) => item !== id), id] : current.filter((item) => item !== id)));
  }

  function selectRecommended() {
    setSelected((current) => [
      ...current,
      ...NORM_CATALOG.filter((doc) => doc.recommended && !current.includes(doc.id)).map((doc) => doc.id),
    ]);
    // Отмеченное должно быть видно: раскрываем разделы рекомендуемых.
    setOpen((current) => new Set([...current, ...NORM_CATALOG.filter((doc) => doc.recommended).map((doc) => doc.group)]));
  }

  function addCustom() {
    const title = draft.trim().slice(0, TITLE_MAX);
    if (!title || custom.length >= CUSTOM_MAX) return;
    setCustom((current) => [...current, title]);
    setDraft("");
  }

  function onDraftKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      addCustom();
    }
  }

  async function save() {
    setSaving(true);
    // Порядок — как в каталоге, чтобы запись не зависела от порядка отметок.
    const data: NormsData = {
      selected: NORM_CATALOG.filter((doc) => selected.includes(doc.id)).map((doc) => doc.id),
      custom: custom.map((title) => ({ title })),
    };
    const ok = row ? await update(row.id, data) : await create(data);
    setSaving(false);
    if (ok) toast.success(t("saved"));
  }

  return (
    <section className="space-y-6 rounded-3xl border border-[#ececf4] bg-white p-5 sm:p-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[15px] font-semibold text-[#0b1024]">{t("catalog")}</h3>
          <button type="button" onClick={selectRecommended} className={PPK_BUTTON_TEXT_CLASS}>
            {t("selectRecommended")}
          </button>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t("searchPlaceholder")}
            ariaLabel={t("searchPlaceholder")}
            found={visible.length}
            total={NORM_CATALOG.length}
            className="min-w-0 flex-1"
          />
          <label className="flex shrink-0 cursor-pointer items-center gap-2.5 text-[14px] text-[#0b1024]">
            <Switch checked={onlySelected} onCheckedChange={setOnlySelected} />
            {t("onlySelected")}
          </label>
        </div>
        {filtering && visible.length === 0 ? (
          <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-6 text-center text-[14px] text-[#6f7282]">
            {onlySelected && query.trim() === "" ? t("nothingSelected") : t("nothingFound")}
          </p>
        ) : null}
        {NORM_GROUPS.map((group) => {
          const all = NORM_CATALOG.filter((doc) => doc.group === group);
          const docs = visible.filter((doc) => doc.group === group);
          if (docs.length === 0) return null;
          const marked = all.filter((doc) => selected.includes(doc.id)).length;
          // При поиске и фильтре найденное показываем сразу, без раскрытия разделов.
          const expanded = filtering || open.has(group);
          const listId = `norm-group-${group}`;
          return (
            <div key={group} className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => toggleGroup(group)}
                disabled={filtering}
                aria-expanded={expanded}
                aria-controls={listId}
                className="flex w-full items-center gap-3 rounded-xl px-1 py-1.5 text-left transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <ChevronDown
                  className={`size-4 shrink-0 text-[#6f7282] transition-transform duration-150 ${expanded ? "" : "-rotate-90"}`}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 text-[14px] font-semibold text-[#0b1024]">{t(`groups.${group}`)}</span>
                <span className="shrink-0 text-[12.5px] text-[#6f7282]">{t("groupCount", { selected: marked, total: all.length })}</span>
              </button>
              {expanded ? (
                <ul id={listId} className="space-y-2">
                  {docs.map((doc) => {
                    const checked = selected.includes(doc.id);
                    const related = linkedJournals(doc, journals);
                    return (
                      <li key={doc.id}>
                        <div
                          className={`rounded-2xl border px-4 py-2.5 transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] ${
                            checked ? "border-[#5566f6]/40 bg-[#f5f6ff]" : "border-[#ececf4] bg-white"
                          }`}
                        >
                          <label className="flex min-h-[28px] w-full cursor-pointer items-start gap-3">
                            <Checkbox
                              className="mt-0.5"
                              checked={checked}
                              onCheckedChange={(value) => toggle(doc.id, value === true)}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[14px] leading-[1.45] text-[#0b1024]">{doc.title}</span>
                              {doc.note ? (
                                <span className="mt-0.5 block text-[12.5px] leading-[1.45] text-[#6f7282]">{doc.note}</span>
                              ) : null}
                            </span>
                            {doc.recommended ? (
                              <span className="shrink-0 rounded-full bg-[#eef0ff] px-2.5 py-0.5 text-[12px] font-medium text-[#3848c7]">
                                {t("recommended")}
                              </span>
                            ) : null}
                          </label>
                          {related.length > 0 ? (
                            <p className="mt-1.5 pl-7 text-[12.5px] leading-[1.5] text-[#6f7282]">
                              {t("journals")}{" "}
                              {related.map((journal, index) => (
                                <span key={journal.code}>
                                  {index > 0 ? ", " : null}
                                  <Link
                                    href={`/journals/${journal.code}`}
                                    className="text-[#3848c7] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5566f6]/30"
                                  >
                                    {journal.name}
                                  </Link>
                                </span>
                              ))}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="space-y-3 border-t border-[#ececf4] pt-5">
        <h3 className="text-[15px] font-semibold text-[#0b1024]">{t("custom")}</h3>
        {custom.length > 0 ? (
          <ul className="space-y-2">
            {custom.map((title, index) => (
              <li
                key={`${index}-${title}`}
                className="flex min-h-[48px] items-center gap-3 rounded-2xl border border-[#ececf4] px-4 py-2"
              >
                <span className="min-w-0 flex-1 text-[14px] leading-[1.45] text-[#0b1024]">{title}</span>
                <button
                  type="button"
                  aria-label={t("remove")}
                  title={t("remove")}
                  onClick={() => setCustom((current) => current.filter((_, i) => i !== index))}
                  className={PPK_ICON_BUTTON_CLASS}
                >
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onDraftKey}
            onBlur={(event) => {
              if (event.relatedTarget !== addRef.current) addCustom();
            }}
            maxLength={TITLE_MAX}
            placeholder={t("customPlaceholder")}
            className={PPK_FIELD_CLASS}
          />
          <button
            ref={addRef}
            type="button"
            // Без ухода фокуса из поля: иначе документ добавился бы дважды.
            onMouseDown={(event) => event.preventDefault()}
            onClick={addCustom}
            disabled={!draft.trim() || custom.length >= CUSTOM_MAX}
            className={`${PPK_BUTTON_PRIMARY_CLASS} shrink-0 justify-center`}
          >
            <Plus className="size-4" />
            {t("add")}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ececf4] pt-5">
        {dirty ? (
          <span className="rounded-full bg-[#fff7e6] px-3 py-1 text-[12.5px] font-medium text-[#8a5a00]">
            {t("unsaved")}
          </span>
        ) : row ? (
          <span className="rounded-full bg-[#e9f7ef] px-3 py-1 text-[12.5px] font-medium text-[#1f7a46]">
            {t("saved")}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={!dirty || saving}
          className={PPK_BUTTON_PRIMARY_CLASS}
        >
          {t("save")}
        </button>
      </div>
    </section>
  );
}
