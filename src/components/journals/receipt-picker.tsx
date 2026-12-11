"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ChevronDown, Package } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { matchesReceiptQuery, type IncomingReceipt } from "@/lib/incoming-receipts";

/**
 * «Выбрать из приёмки и партий»: строки журналов приёмки продукции и
 * входного контроля сырья точки документа плюс складские партии
 * (`/api/receipts`). Общий для журналов, где вписывают уже принятое:
 * прослеживаемость, акт списания, металлопримеси
 * (spec traceability-receipts-2026-12-11, journal-receipts-reuse-2026-12-11).
 */
export function ReceiptPicker(props: {
  /** Документ журнала: поступления его точки и общие. */
  documentId: string;
  onPick: (receipt: IncomingReceipt) => void;
  disabled?: boolean;
}) {
  const { documentId } = props;
  const ui = useTranslations("journalControls.receiptPicker");
  const format = useFormatter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [receipts, setReceipts] = useState<IncomingReceipt[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || receipts) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/receipts?documentId=${encodeURIComponent(documentId)}`);
        if (!response.ok) throw new Error("load failed");
        const data = (await response.json()) as { receipts?: IncomingReceipt[] };
        if (!cancelled) setReceipts(Array.isArray(data.receipts) ? data.receipts : []);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [receipts, documentId, open]);

  const filtered = (receipts ?? []).filter((receipt) => matchesReceiptQuery(receipt, query));

  function day(iso: string) {
    return format.dateTime(new Date(`${iso}T00:00:00Z`), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
  }

  function sourceLabel(receipt: IncomingReceipt) {
    if (receipt.source === "batch") return ui("source.batch");
    if (receipt.journalCode === "incoming_control") return ui("source.incoming_control");
    if (receipt.journalCode === "incoming_raw_materials_control") return ui("source.incoming_raw_materials_control");
    return ui("source.acceptance");
  }

  function unitLabel(unit: string) {
    switch (unit) {
      case "g": return ui("units.g");
      case "t": return ui("units.t");
      case "l": return ui("units.l");
      case "ml": return ui("units.ml");
      case "pcs": return ui("units.pcs");
      default: return ui("units.kg");
    }
  }

  function details(receipt: IncomingReceipt) {
    return [
      receipt.receivedAt ? `${sourceLabel(receipt)} ${day(receipt.receivedAt)}` : sourceLabel(receipt),
      receipt.supplier,
      receipt.batchNumber ? ui("batchNumber", { number: receipt.batchNumber }) : "",
      receipt.quantity > 0 ? `${format.number(receipt.quantity)} ${unitLabel(receipt.unit)}` : "",
      receipt.expiryDate ? ui("expiry", { date: day(receipt.expiryDate) }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={props.disabled}
          className="h-10 w-full justify-between rounded-xl border-[#d8dae6] px-3.5 text-[13.5px] font-medium text-[#3848c7] shadow-none transition-colors duration-150 hover:bg-[#f5f6ff]"
        >
          <span className="flex items-center gap-1.5">
            <Package className="size-4" />
            {ui("button")}
          </span>
          <ChevronDown className="size-4 text-[#9b9fb3]" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(480px,calc(100vw-3rem))] rounded-2xl border-[#ececf4] p-2">
        <p className="px-2 pb-2 text-[12px] leading-snug text-[#6f7282]">{ui("hint")}</p>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={ui("search")}
          className="h-9 rounded-xl border-[#dcdfed] px-3 text-[13px]"
        />
        <div className="mt-2 max-h-[320px] space-y-1 overflow-y-auto">
          {failed ? (
            <p className="px-2 py-4 text-center text-[13px] text-[#a13a32]">
              {ui("loadFailed")}
            </p>
          ) : receipts === null ? (
            <p className="px-2 py-4 text-center text-[13px] text-[#9b9fb3]">{ui("loading")}</p>
          ) : filtered.length === 0 ? (
            <p className="px-2 py-4 text-center text-[13px] text-[#9b9fb3]">
              {receipts.length === 0
                ? ui("empty")
                : ui("nothingFound")}
            </p>
          ) : (
            filtered.map((receipt) => (
              <button
                key={receipt.key}
                type="button"
                onClick={() => {
                  props.onPick(receipt);
                  setOpen(false);
                }}
                className="block w-full rounded-xl px-3 py-2 text-left transition-colors duration-150 hover:bg-[#f5f6ff] focus-visible:bg-[#f5f6ff] focus-visible:outline-none"
              >
                <span className="block text-[13.5px] font-medium text-[#0b1024]">
                  {receipt.productName}
                </span>
                <span className="mt-0.5 block text-[12px] text-[#6f7282]">{details(receipt)}</span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

