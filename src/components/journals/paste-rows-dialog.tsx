"use client";

import { useRef, useState } from "react";
import { ClipboardPaste, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  JOURNAL_DIALOG_BODY_CLASS,
  JOURNAL_DIALOG_CONTENT_WIDE_CLASS,
  JOURNAL_DIALOG_ERROR_CLASS,
  JOURNAL_DIALOG_FIELD_CLASS,
  JOURNAL_DIALOG_FIELD_CONTROL_CLASS,
  JOURNAL_DIALOG_FIELD_INVALID_CLASS,
  JOURNAL_DIALOG_FIELD_LABEL_CLASS,
  JOURNAL_DIALOG_FOOTER_CLASS,
  JOURNAL_DIALOG_HEADER_CLASS,
  JOURNAL_DIALOG_SUBMIT_CLASS,
  JOURNAL_DIALOG_TITLE_CLASS,
} from "@/components/journals/journal-responsive";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { humanizeFetchError } from "@/lib/humanize-fetch-error";
import { cn } from "@/lib/utils";

/** Поле, которое меняется от партии к партии (номер партии, дата фасовки). */
export type PasteRowsField = {
  key: string;
  label: string;
  type: "text" | "date" | "time";
  required?: boolean;
  placeholder?: string;
  /** Клавиатура телефона для чисел: «decimal» — кг, °C. */
  inputMode?: "decimal" | "numeric";
};

/** Скопированная строка в окне вставки. */
export type PasteRowsItem = {
  /** Индекс строки в «скопированном» — по нему журнал соберёт новую строку. */
  index: number;
  /** Что это за строка: сырьё / товар. */
  title: string;
  /** Что остаётся как в копии: ПФ, количество, поставщик. */
  subtitle?: string;
  values: Record<string, string>;
};

export type PasteRowsResult = { index: number; values: Record<string, string> };

/**
 * «Вставить · N» в панели документа — видна, когда в этом журнале есть
 * скопированные строки (из этого или другого документа).
 */
export function PasteRowsButton({
  count,
  onClick,
  disabled,
  className,
}: {
  count: number;
  onClick: () => void;
  disabled?: boolean;
  /** Размер под соседние кнопки панели журнала. */
  className?: string;
}) {
  const t = useTranslations("journalControls.rowClipboard");
  if (count <= 0) return null;
  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      onClick={onClick}
      title={t("pasteHint")}
      data-testid="paste-rows"
      className={cn(
        "h-9 gap-1.5 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px] font-medium text-[#5566f6] shadow-none transition-colors duration-150 hover:bg-[#f3f4fe] hover:text-[#5566f6]",
        className
      )}
    >
      <ClipboardPaste className="size-4" />
      {t("paste", { count })}
    </Button>
  );
}

type PasteRowsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly PasteRowsItem[];
  fields: readonly PasteRowsField[];
  /** Общая дата всех строк. Нет подписи — нет и поля (акт забраковки). */
  dateLabel?: string;
  defaultDate?: string;
  description: string;
  /**
   * Сохранить новые строки. `false` — журнал уже сказал, что не так
   * (свой тост), окно остаётся открытым с введёнными значениями.
   */
  onPaste: (rows: PasteRowsResult[], date: string) => Promise<void | boolean>;
  onForget: () => void;
};

/**
 * Окно «Вставить строки»: одна дата на все строки и только те поля,
 * что меняются от варки к варке. Остальное берётся из скопированных
 * строк как есть. Enter в поле — к тому же полю следующей строки.
 */
export function PasteRowsDialog(props: PasteRowsDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={props.open} onOpenChange={(next) => (busy ? undefined : props.onOpenChange(next))}>
      <DialogContent className={JOURNAL_DIALOG_CONTENT_WIDE_CLASS} data-testid="paste-rows-dialog">
        {/* Тело монтируется заново при каждом открытии: правки прошлой
            вставки не «выстреливают», фокус — сразу в номер партии. */}
        <PasteRowsForm {...props} busy={busy} setBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}

function PasteRowsForm({
  onOpenChange,
  items,
  fields,
  dateLabel,
  defaultDate,
  description,
  onPaste,
  onForget,
  busy,
  setBusy,
}: PasteRowsDialogProps & { busy: boolean; setBusy: (busy: boolean) => void }) {
  const t = useTranslations("journalControls.rowClipboard");
  const [date, setDate] = useState(defaultDate ?? "");
  const [drafts, setDrafts] = useState<PasteRowsItem[]>(() =>
    items.map((item) => ({ ...item, values: { ...item.values } }))
  );
  const [showErrors, setShowErrors] = useState(false);
  const submitRef = useRef<HTMLButtonElement | null>(null);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());

  const missing = (item: PasteRowsItem, field: PasteRowsField) =>
    Boolean(field.required) && !(item.values[field.key] ?? "").trim();
  const dateMissing = Boolean(dateLabel) && !date.trim();
  const hasErrors = dateMissing || drafts.some((item) => fields.some((field) => missing(item, field)));

  function setValue(index: number, key: string, value: string) {
    setDrafts((current) =>
      current.map((item) => (item.index === index ? { ...item, values: { ...item.values, [key]: value } } : item))
    );
  }

  function focusNext(position: number, fieldKey: string) {
    const next = drafts[position + 1];
    const target = next ? inputRefs.current.get(`${next.index}:${fieldKey}`) : null;
    if (target) {
      target.focus();
      target.select?.();
      return;
    }
    submitRef.current?.focus();
  }

  async function submit() {
    if (drafts.length === 0) return;
    if (hasErrors) {
      setShowErrors(true);
      return;
    }
    setBusy(true);
    try {
      const saved = await onPaste(
        drafts.map((item) => ({ index: item.index, values: item.values })),
        date
      );
      if (saved !== false) onOpenChange(false);
    } catch (error) {
      toast.error(humanizeFetchError(error, t("pasteFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader className={JOURNAL_DIALOG_HEADER_CLASS}>
        <DialogTitle className={JOURNAL_DIALOG_TITLE_CLASS}>{t("dialogTitle")}</DialogTitle>
      </DialogHeader>
      <div className={`${JOURNAL_DIALOG_BODY_CLASS} space-y-4`}>
        <DialogDescription className="text-[13px] leading-snug text-[#6f7282]">{description}</DialogDescription>

        {dateLabel ? (
          <label className={cn(JOURNAL_DIALOG_FIELD_CLASS, "block sm:max-w-[260px]", showErrors && dateMissing && JOURNAL_DIALOG_FIELD_INVALID_CLASS)}>
            <span className={JOURNAL_DIALOG_FIELD_LABEL_CLASS}>{dateLabel}</span>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className={JOURNAL_DIALOG_FIELD_CONTROL_CLASS}
            />
          </label>
        ) : null}

        {drafts.length === 0 ? (
          <div className="rounded-2xl bg-[var(--app-veil)] px-4 py-4 text-[14px] text-[#6f7282]">{t("nothingLeft")}</div>
        ) : (
          <ol className="space-y-2.5">
            {drafts.map((item, position) => (
              <li key={item.index} className="rounded-2xl bg-[var(--app-veil)] px-3.5 py-3" data-testid="paste-rows-item">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 w-5 shrink-0 text-[12.5px] tabular-nums text-[#8a8fa3]">{position + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold text-[#0b1024]">{item.title || "—"}</div>
                    {item.subtitle ? <div className="truncate text-[12.5px] text-[#6f7282]">{item.subtitle}</div> : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrafts((current) => current.filter((draft) => draft.index !== item.index))}
                    title={t("removeRow")}
                    aria-label={t("removeRow")}
                    className="-mr-1 -mt-1 shrink-0 rounded-lg p-1.5 text-[#8a8fa3] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] hover:text-[#0b1024]"
                  >
                    <X className="size-4" />
                  </button>
                </div>
                {fields.length > 0 ? (
                  <div className={cn("mt-2.5 grid grid-cols-1 gap-2 pl-7", fields.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                    {fields.map((field) => {
                      const invalid = showErrors && missing(item, field);
                      return (
                        <label key={field.key} className={cn(JOURNAL_DIALOG_FIELD_CLASS, "block", invalid && JOURNAL_DIALOG_FIELD_INVALID_CLASS)}>
                          <span className={JOURNAL_DIALOG_FIELD_LABEL_CLASS}>{field.label}</span>
                          <input
                            ref={(node) => {
                              const key = `${item.index}:${field.key}`;
                              if (node) inputRefs.current.set(key, node);
                              else inputRefs.current.delete(key);
                            }}
                            type={field.type}
                            value={item.values[field.key] ?? ""}
                            placeholder={field.placeholder}
                            inputMode={field.inputMode}
                            autoFocus={position === 0 && field === fields[0]}
                            onFocus={(event) => {
                              if (field.type === "text") event.currentTarget.select();
                            }}
                            onChange={(event) => setValue(item.index, field.key, event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key !== "Enter") return;
                              event.preventDefault();
                              focusNext(position, field.key);
                            }}
                            enterKeyHint="next"
                            aria-invalid={invalid || undefined}
                            className={JOURNAL_DIALOG_FIELD_CONTROL_CLASS}
                          />
                          {invalid ? <span className={JOURNAL_DIALOG_ERROR_CLASS}>{t("required")}</span> : null}
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        {drafts.length > 1 && fields.length > 0 ? <p className="text-[12.5px] text-[#8a8fa3] max-sm:hidden">{t("enterHint")}</p> : null}
      </div>
      <div className={cn(JOURNAL_DIALOG_FOOTER_CLASS, "justify-between")}>
        <button
          type="button"
          onClick={() => {
            onForget();
            onOpenChange(false);
          }}
          disabled={busy}
          className="rounded-lg px-2 py-1.5 text-[13px] text-[#6f7282] transition-colors duration-150 hover:bg-[var(--app-veil)] hover:text-[#0b1024]"
        >
          {t("forget")}
        </button>
        <Button
          ref={submitRef}
          type="button"
          onClick={() => void submit()}
          disabled={busy || drafts.length === 0}
          className={JOURNAL_DIALOG_SUBMIT_CLASS}
        >
          {busy ? t("pasting") : t("submit", { count: drafts.length })}
        </Button>
      </div>
    </>
  );
}
