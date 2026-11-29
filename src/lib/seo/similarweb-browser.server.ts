import { randomBytes } from "node:crypto";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { isIntegrationCryptoConfigured } from "@/lib/integration-crypto";
import { createSimilarwebBrowserProxy } from "./similarweb-browser-proxy.server";
import { isSimilarwebBrowserUrl, ownsSimilarwebLogin, SIMILARWEB_LOGIN_TTL_MS, SIMILARWEB_LOGIN_VIEWPORT } from "./similarweb-browser-policy";
import { loadSimilarwebLocalSession, loadSimilarwebBrowserState, resolveSimilarwebProxyUrl, saveSimilarwebConnection } from "./similarweb-client.server";

type Login = {
  owner: string; expiresAt: number; browser: Browser; context: BrowserContext;
  page: Page; closeProxy: () => Promise<void>; timer: NodeJS.Timeout;
  authenticated: () => boolean;
  queue: Promise<unknown>;
};
const globalStore = globalThis as typeof globalThis & { swLogins?: Map<string, Login>; swStarting?: boolean };
const sessions = globalStore.swLogins ??= new Map<string, Login>();

export class SimilarwebLoginError extends Error {}

export async function closeSimilarwebLogin(id: string, owner: string) {
  const session = sessions.get(id);
  if (!session || session.owner !== owner) return;
  sessions.delete(id); clearTimeout(session.timer);
  try { await session.browser.close(); } finally { await session.closeProxy(); }
}

export async function createSimilarwebBrowser() {
  const transport = await createSimilarwebBrowserProxy(resolveSimilarwebProxyUrl());
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: true, proxy: transport.proxy });
    const context = await browser.newContext({
      viewport: SIMILARWEB_LOGIN_VIEWPORT, acceptDownloads: false,
      serviceWorkers: "block", storageState: loadSimilarwebBrowserState(),
    });
    const cookies = loadSimilarwebLocalSession().filter(c => /(^|\.)similarweb\.com$/.test(c.domain));
    await context.addCookies(cookies.map(c => ({ ...c, sameSite: "Lax" as const })));
    await context.route("**/*", route => isSimilarwebBrowserUrl(route.request().url()) ? route.continue() : route.abort());
    let accountResponseSeen = false;
    context.on("page", page => {
      page.on("response", response => {
        const url = new URL(response.url());
        if (url.origin === "https://pro.similarweb.com" && url.pathname === "/api/userdata/preferences"
          && response.status() === 200 && response.headers()["content-type"]?.includes("application/json")) accountResponseSeen = true;
      });
      page.on("dialog", dialog => { void dialog.dismiss().catch(() => {}); });
      page.on("download", download => { void download.cancel().catch(() => {}); });
      if (context.pages().length > 4) void page.close().catch(() => {});
    });
    return { browser, context, closeProxy: transport.close, authenticated: () => accountResponseSeen };
  } catch {
    await browser?.close().catch(() => {}); await transport.close();
    throw new SimilarwebLoginError("Не удалось открыть Similarweb. Проверьте подключение и повторите попытку.");
  }
}

async function verified(session: Pick<Login, "page" | "authenticated">) {
  if (new URL(session.page.url()).hostname !== "pro.similarweb.com") return false;
  // Observe the provider's own authenticated requests; do not infer login from stored cookies.
  return session.authenticated() || session.page.getByText(/Welcome back,/).first().isVisible().catch(() => false);
}

async function persist(session: Login) {
  if (!await verified(session)) throw new SimilarwebLoginError("Войдите в аккаунт Similarweb в окне ниже и снова нажмите «Готово».");
  const state = await session.context.storageState();
  const cookies = state.cookies.filter(c => /(^|\.)similarweb\.com$/.test(c.domain));
  return saveSimilarwebConnection({ cookies, browserState: { origins: state.origins }, browserVerifiedAt: new Date().toISOString() });
}

export async function startSimilarwebLogin(owner: string) {
  if (!isIntegrationCryptoConfigured()) throw new SimilarwebLoginError("Не настроено защищённое хранение сессии.");
  if (globalStore.swStarting) throw new SimilarwebLoginError("Окно входа уже открывается. Подождите немного.");
  globalStore.swStarting = true;
  try {
    for (const [id, session] of sessions) if (session.owner === owner || session.expiresAt <= Date.now()) await closeSimilarwebLogin(id, session.owner);
    if (sessions.size >= 2) throw new SimilarwebLoginError("Сейчас открыто другое окно входа. Повторите позже.");
    const resources = await createSimilarwebBrowser();
    const id = randomBytes(24).toString("hex");
    let page: Page;
    try { page = await resources.context.newPage(); }
    catch { await resources.browser.close(); await resources.closeProxy(); throw new SimilarwebLoginError("Не удалось открыть окно входа."); }
    const session: Login = { ...resources, page, owner, expiresAt: Date.now() + SIMILARWEB_LOGIN_TTL_MS,
      timer: setTimeout(() => { void closeSimilarwebLogin(id, owner).catch(() => {}); }, SIMILARWEB_LOGIN_TTL_MS), queue: Promise.resolve() };
    session.timer.unref(); sessions.set(id, session);
    resources.context.on("page", next => { if (!next.isClosed()) session.page = next; });
    try {
      await page.goto("https://pro.similarweb.com/", { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.getByText(/Welcome back,/).first().waitFor({ timeout: 12000 }).catch(() => {});
      if (await verified(session)) {
        const connection = await persist(session); await closeSimilarwebLogin(id, owner);
        return { connected: true, connection };
      }
      return { connected: false, id, expiresAt: session.expiresAt };
    } catch {
      await closeSimilarwebLogin(id, owner);
      throw new SimilarwebLoginError("Similarweb пока не открылся. Повторите попытку через минуту.");
    }
  } finally { globalStore.swStarting = false; }
}

export function withSimilarwebLogin<T>(id: string, owner: string, work: (session: Login) => Promise<T>): Promise<T> {
  const session = sessions.get(id);
  if (!session || !ownsSimilarwebLogin(session.owner, owner, session.expiresAt)) throw new SimilarwebLoginError("Окно входа закрыто. Нажмите «Подключить Similarweb» ещё раз.");
  const run = session.queue.then(async () => {
    if (!sessions.has(id) || session.expiresAt <= Date.now()) throw new SimilarwebLoginError("Время входа истекло. Откройте окно снова.");
    const pages = session.context.pages();
    if (session.page.isClosed() && pages.length) session.page = pages[pages.length - 1];
    session.page.setDefaultTimeout(10000);
    return work(session);
  });
  session.queue = run.catch(() => {});
  return run;
}

export async function finishSimilarwebLogin(id: string, owner: string) {
  const connection = await withSimilarwebLogin(id, owner, persist);
  await closeSimilarwebLogin(id, owner);
  return { connected: true, connection };
}
