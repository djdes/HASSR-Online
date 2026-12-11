import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { renderLoginAccessEmail } from "@/lib/email";
import { loginAccessNotice } from "@/lib/login-access.server";

const LINK = "https://wesetup.ru/api/auth/magic/secret-token-123";

test("email: organization, login and the one-time button; no password", async () => {
  const { subject, html } = await renderLoginAccessEmail({
    to: "owner@example.ru",
    name: "Анна",
    organizationName: "ООО «Ромашка»",
    loginUrl: "https://wesetup.ru/login",
    autoLoginUrl: LINK,
    autoLoginDays: 7,
  });
  assert.match(subject, /СЕТАП/);
  assert.match(subject, /Ромашка/);
  assert.match(html, /owner@example\.ru/);
  assert.match(html, /data-auto-login/);
  assert.ok(html.includes(LINK));
  assert.match(html, /Войти в кабинет/);
  assert.doesNotMatch(html, /Пароль:/);
});

test("Telegram/SMS notice: no link, no password — only where to sign in", async () => {
  const emailed = await loginAccessNotice({ locale: "ru", organizationName: "ООО «Ромашка»", login: "owner@example.ru", emailed: "owner@example.ru", loginUrl: "https://wesetup.ru/login" });
  assert.match(emailed, /отправлен на почту owner@example\.ru/);
  assert.match(emailed, /wesetup\.ru\/login/);
  assert.doesNotMatch(emailed, /magic|https?:/);
  const plain = await loginAccessNotice({ locale: "en", organizationName: "Cafe", login: "+79990001122", emailed: null, loginUrl: "https://wesetup.ru/login" });
  assert.match(plain, /\+79990001122/);
});

test("the secret goes only by email: Telegram and SMS send the notice", () => {
  const source = readFileSync("src/lib/login-access.server.ts", "utf8");
  assert.match(source, /sendTelegramMessage\(user\.telegramChatId, notice,/);
  assert.match(source, /message: notice/);
  assert.equal(source.match(/autoLoginUrl/g)?.length, 2, "the link is created and handed to the email only");
  const route = readFileSync("src/app/api/root/organizations/[id]/employees/[userId]/login-access/route.ts", "utf8");
  assert.match(route, /await requireSuperRoot\(\)/);
  assert.doesNotMatch(route, /autoLoginUrl|magic/i);
});
