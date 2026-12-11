"use client";

import { useEffect, useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { receiptDays, type IncomingReceipt } from "@/lib/incoming-receipts";

/**
 * «Заполнить из приёмки»: поставки выбранного дня из журналов приёмки
 * продукции и входного контроля сырья (и складские партии) списком
 * с галочками; отмеченные становятся строками журнала. Уже перенесённые
 * (по `receiptKey`) видны, но отметить их нельзя — дублей не будет
 * (spec journal-receipts-reuse-2026-12-11, AC4).
 */
export function ReceiptImportDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
  /** Ключи поступлений, которые уже стали строками этого журнала. */
  importedKeys: ReadonlySet<string>;
  onImport: (receipts: IncomingReceipt[]) => void;
}) {
  const { open, documentId, importedKeys } = props;
  const ui = useTranslations("journalControls.receiptImport");
  const pickerT = useTranslations("journalControls.receiptPicker");
  const format = useFormatter();
  const [receipts, setReceipts] = useState<IncomingReceipt[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [day, setDay] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setReceipts(null);
    setFailed(false);
    setSelected([]);
    void (async () => {
      try {
        const response = await fetch(`/api/receipts?documentId=${encodeURIComponent(documentId)}`);
        if (!response.ok) throw new Error("load failed");
        const data = (await response.json()) as { receipts?: IncomingReceipt[] };
        if (cancelled) return;
        const list = Array.isArray(data.receipts) ? data.receipts : [];
        setReceipts(list);
        setDay(receiptDays(list)[0] ?? "");
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId, open]);

  const days = useMemo(() => receiptDays(receipts ?? []), [receipts]);
  const dayReceipts = useMemo(
    () => (receipts ?? []).filter((receipt) => receipt.receivedAt === day),
    [day, receipts]
  );
  const selectable = dayReceipts.filter((receipt) => !importedKeys.has(receipt.key));
  const allSelected = selectable.length > 0 && selectable.every((receipt) => selected.includes(receipt.key));

  function dayLabel(iso: string) {
    return format.dateTime(new Date(`${iso}T00:00:00Z`), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    });
  }

  function unitLabel(unit: string) {
    switch (unit) {
      case "g": return pickerT("units.g");
      case "t": return pickerT("units.t");
      case "l": return pickerT("units.l");
      case "ml": return pickerT("units.ml");
      case "pcs": return pickerT("units.pcs");
      default: return pickerT("units.kg");
    }
  }

  function details(receipt: IncomingReceipt) {
    return [
      receipt.receivedTime,
      receipt.manufacturer,
      receipt.supplier && receipt.supplier !== receipt.manufacturer ? receipt.supplier : "",
      receipt.quantity > 0 ? `${format.number(receipt.quantity)} ${unitLabel(receipt.unit)}` : "",
      receipt.expiryDate ? pickerT("expiry", { date: dayLabel(receipt.expiryDate) }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function toggle(key: string, checked: boolean) {
    setSelected((current) =>
      checked ? Array.from(new Set([...current, key])) : current.filter((item) => item !== key)
    );
  }

  function submit() {
    const picked = dayReceipts.filter(
      (receipt) => selected.includes(receipt.key) && !importedKeys.has(receipt.key)
    );
    if (picked.length === 0) return;
    props.onImport(picked);
    props.onOpenChange(false);
  }

  const count = selected.filter((key) => selectable.some((receipt) => receipt.key === key)).length;

  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] rounded-[28px] border-0 p-0 sm:max-w-[640px]">
        <DialogHeader className="px-5 pt-6 sm:px-8">
          <DialogTitle className="text-[20px] font-semibold text-[#0b1024]">{ui("title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 px-5 pb-6 sm:px-8">
          <p className="text-[13px] leading-snug text-[#6f7282]">{ui("hint")}</p>
          {failed ? (
            <p className="py-6 text-center text-[13.5px] text-[#a13a32]">{ui("loadFailed")}</p>
          ) : receipts === null ? (
            <p className="py-6 text-center text-[13.5px] text-[#9b9fb3]">{ui("loading")}</p>
          ) : days.length === 0 ? (
            <p className="py-6 text-center text-[13.5px] text-[#6f7282]">{ui("none")}</p>
          ) : (
            <>
              <div className="space-y-2">
                <Label className="text-[13px] text-[#6f7282]">{ui("day")}</Label>
                <Select
                  value={day}
                  onValueChange={(value) => {
                    setDay(value);
                    setSelected([]);
                  }}
                >
                  <SelectTrigger className="h-10 rounded-xl px-4 text-[14px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {days.map((item) => (
                      <SelectItem key={item} value={item}>
                        {dayLabel(item)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {dayReceipts.length === 0 ? (
                <p className="py-4 text-center text-[13.5px] text-[#6f7282]">{ui("empty")}</p>
              ) : (
                <div className="space-y-1">
                  {selectable.length > 0 ? (
                    <label className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] font-medium text-[#0b1024] hover:bg-[var(--app-veil-hover)]">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={(checked) =>
                          setSelected(checked === true ? selectable.map((receipt) => receipt.key) : [])
                        }
                      />
                      {ui("selectAll")}
                    </label>
                  ) : null}
                  <div className="max-h-[360px] space-y-1 overflow-y-auto">
                    {dayReceipts.map((receipt) => {
                      const imported = importedKeys.has(receipt.key);
                      return (
                        <label
                          key={receipt.key}
                          data-receipt-key={receipt.key}
                          className={`flex items-start gap-3 rounded-xl px-3 py-2 ${
                            imported ? "cursor-default opacity-60" : "cursor-pointer hover:bg-[var(--app-veil-hover)]"
                          }`}
                        >
                          <Checkbox
                            className="mt-0.5"
                            checked={imported || selected.includes(receipt.key)}
                            disabled={imported}
                            onCheckedChange={(checked) => toggle(receipt.key, checked === true)}
                          />
                          <span className="min-w-0">
                            <span className="block text-[13.5px] font-medium text-[#0b1024]">
                              {receipt.productName}
                              {imported ? (
                                <span className="ml-2 text-[12px] font-normal text-[#6f7282]">{ui("added")}</span>
                              ) : null}
                            </span>
                            <span className="mt-0.5 block text-[12px] text-[#6f7282]">{details(receipt)}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={count === 0}
              onClick={submit}
              className="h-10 rounded-xl bg-[#5566f6] px-6 text-[14px] font-medium text-white hover:bg-[#4a5bf0]"
            >
              {ui("submit", { count })}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
