import assert from "node:assert/strict";
import test from "node:test";

import { sendProposalOpenOnce } from "./proposal-open-beacon";

/*
 * Маячок веб-версии КП (2026-12-04): после загрузки страницы — один POST на
 * `/api/kp/c/<токен>/open` за сессию вкладки; обновление страницы не
 * считается заново. Хранилище недоступно (приватный режим) — открытие всё
 * равно отмечается.
 */

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

test("первое открытие отправляет отметку, повторное в той же сессии — нет", () => {
  const storage = memoryStorage();
  const sent: string[] = [];
  assert.equal(sendProposalOpenOnce("abc123def456.sig", storage, (url) => sent.push(url)), true);
  assert.equal(sendProposalOpenOnce("abc123def456.sig", storage, (url) => sent.push(url)), false);
  assert.deepEqual(sent, ["/api/kp/c/abc123def456.sig/open"]);
  assert.equal(storage.values.get("kp-open:abc123def456.sig"), "1");
});

test("другая ссылка в той же сессии отмечается отдельно", () => {
  const storage = memoryStorage();
  const sent: string[] = [];
  sendProposalOpenOnce("first0000001.sig", storage, (url) => sent.push(url));
  sendProposalOpenOnce("second000002.sig", storage, (url) => sent.push(url));
  assert.deepEqual(sent, ["/api/kp/c/first0000001.sig/open", "/api/kp/c/second000002.sig/open"]);
});

test("хранилище недоступно или бросает ошибку — отметка всё равно уходит", () => {
  const sent: string[] = [];
  assert.equal(sendProposalOpenOnce("abc123def456.sig", null, (url) => sent.push(url)), true);
  const broken = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.equal(sendProposalOpenOnce("abc123def456.sig", broken, (url) => sent.push(url)), true);
  assert.equal(sent.length, 2);
});
