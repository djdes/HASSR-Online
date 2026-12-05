"use client";

import { useEffect } from "react";

type OpenStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

/**
 * Отметка «клиент открыл КП» один раз за сессию вкладки: ключ
 * `kp-open:<токен>` в `sessionStorage`, обновление страницы заново не
 * считается. Хранилище недоступно — отметка всё равно уходит. Возвращает,
 * отправлена ли отметка.
 */
export function sendProposalOpenOnce(token: string, storage: OpenStorage | null, send: (url: string) => void): boolean {
  const key = `kp-open:${token}`;
  try {
    if (storage?.getItem(key)) return false;
    storage?.setItem(key, "1");
  } catch {
    // Приватный режим или запрет хранилища — считаем открытие.
  }
  send(`/api/kp/c/${encodeURIComponent(token)}/open`);
  return true;
}

/** Маячок веб-версии КП: после загрузки в браузере — POST на `/api/kp/c/<токен>/open`. */
export function ProposalOpenBeacon({ token }: { token: string }) {
  useEffect(() => {
    let storage: OpenStorage | null = null;
    try {
      storage = window.sessionStorage;
    } catch {
      storage = null;
    }
    sendProposalOpenOnce(token, storage, (url) => {
      void fetch(url, { method: "POST", keepalive: true }).catch(() => undefined);
    });
  }, [token]);
  return null;
}
