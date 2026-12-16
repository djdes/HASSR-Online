"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  ROW_CLIPBOARD_EVENT,
  buildRowClipboard,
  clearRowClipboard,
  readRowClipboard,
  resolveRowClipboardShortcut,
  rowClipboardKey,
  writeRowClipboard,
  type RowClipboard,
} from "@/lib/journal-row-clipboard";

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * «Скопированные строки» журнала (`journal-row-clipboard.ts`): что лежит
 * в буфере этого журнала сейчас. Обновляется при копировании в этой
 * вкладке и в любой другой (событие `storage`).
 */
export function useRowClipboard<T>(journalCode: string, parseRow: (value: unknown) => T | null) {
  const parseRef = useRef(parseRow);
  useEffect(() => {
    parseRef.current = parseRow;
  }, [parseRow]);
  const [clipboard, setClipboard] = useState<RowClipboard<T> | null>(null);

  useEffect(() => {
    const storage = browserStorage();
    if (!storage) return;
    const reload = () => setClipboard(readRowClipboard(storage, journalCode, (value) => parseRef.current(value)));
    reload();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === rowClipboardKey(journalCode)) reload();
    };
    const onLocal = (event: Event) => {
      const code = (event as CustomEvent<{ journalCode?: string }>).detail?.journalCode;
      if (!code || code === journalCode) reload();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(ROW_CLIPBOARD_EVENT, onLocal);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(ROW_CLIPBOARD_EVENT, onLocal);
    };
  }, [journalCode]);

  const notify = useCallback(() => {
    window.dispatchEvent(new CustomEvent(ROW_CLIPBOARD_EVENT, { detail: { journalCode } }));
  }, [journalCode]);

  /** Скопировать строки. false — браузер не дал сохранить (приватный режим, переполнение). */
  const copy = useCallback(
    (rows: readonly T[], sourceDocumentId?: string | null) => {
      const storage = browserStorage();
      if (!storage || rows.length === 0) return false;
      const next = buildRowClipboard({ journalCode, rows, now: new Date(), sourceDocumentId });
      if (!writeRowClipboard(storage, next)) return false;
      setClipboard(next);
      notify();
      return true;
    },
    [journalCode, notify]
  );

  const clear = useCallback(() => {
    const storage = browserStorage();
    if (storage) clearRowClipboard(storage, journalCode);
    setClipboard(null);
    notify();
  }, [journalCode, notify]);

  return {
    rows: clipboard?.rows ?? ([] as T[]),
    count: clipboard?.rows.length ?? 0,
    copiedAt: clipboard?.copiedAt ?? null,
    sourceDocumentId: clipboard?.sourceDocumentId ?? null,
    copy,
    clear,
  };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Ctrl/⌘+C — скопировать выделенные строки, Ctrl/⌘+V — вставить.
 * Решение «чьё это нажатие» — `resolveRowClipboardShortcut`: в полях
 * ввода, при выделенном тексте и при открытом окне клавиши остаются
 * браузеру.
 */
export function useRowClipboardShortcuts(options: {
  enabled: boolean;
  canCopy: boolean;
  canPaste: boolean;
  onCopy: () => void;
  onPaste: () => void;
}) {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    if (!options.enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      const current = latest.current;
      const selection = window.getSelection();
      const action = resolveRowClipboardShortcut({
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        inEditable: isEditableTarget(event.target) || isEditableTarget(document.activeElement),
        hasTextSelection: Boolean(selection && !selection.isCollapsed && selection.toString().trim()),
        dialogOpen: Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]')),
        canCopy: current.canCopy,
        canPaste: current.canPaste,
      });
      if (!action) return;
      event.preventDefault();
      if (action === "copy") current.onCopy();
      else current.onPaste();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [options.enabled]);
}
