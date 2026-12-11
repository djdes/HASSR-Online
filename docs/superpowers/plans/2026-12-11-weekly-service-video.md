# Еженедельное видео о сервисе (YouTube + Rutube) — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** раз в неделю ИИ пишет сценарий ролика о WeSetup, этот ПК озвучивает и рендерит его в Remotion, root смотрит ролик в админке и одной кнопкой публикует в YouTube и Rutube.

**Architecture:** состояние — Prisma-модель `WeeklyVideo`, тик из `/api/cron/max-channel` (как `src/lib/weekly-issue`). Сценарий — `codex-gateway` (ProjectsFlow). Локальный агент `scripts/weekly-video/agent.ts` по bearer-токену берёт задания с арендой: рендер (ElevenLabs + Remotion) и публикацию в Rutube (api-anything). YouTube загружает сервер (OAuth Google, resumable upload — порт из yesbeat-admin).

**Tech Stack:** Next.js route handlers, Prisma/PostgreSQL (`prisma db push`, без миграций), zod, node:test + tsx, Remotion 4.0.528 (`@remotion/bundler`/`renderer`), ElevenLabs через curl+прокси (как `scripts/landing-video/voice.mjs`), api-anything (`C:/www/api-anything/node_modules/api-anything/dist/index.js`).

**Spec:** `docs/superpowers/specs/2026-12-11-weekly-service-video-design.md`

## Global Constraints

- Публикация только по явному нажатию root; авто-публикации нет.
- Факты в сценарии — только из переданных фактов; сценарий с неизвестным `screen` или превышением длины отклоняется.
- Нет двойной загрузки: YouTube — сохранённый `uploadUri` до передачи байтов, после ошибки статус `uncertain` и только ручное «Возобновить» с опросом сессии; Rutube — перед загрузкой поиск ролика с тем же названием в канале.
- Видео 1920×1080, 30 fps, H.264; фирменные цвета/шрифт как в `remotion/daily-tip.tsx` (Manrope, `#0b1024`, `#5566f6`, `#7a5cff`, `#a3f7d7`).
- Голос ElevenLabs `ymDCYd8puC7gYjxIamPt`; нет ключа/кредитов → рендер без голоса (субтитры, слайды по 5 с), в выпуске флаг `voiced=false`.
- Скриншоты — только из `public/landing/screens/2026-11-21/*-desktop.webp` (ключи: `dashboard`, `grid`, `inspection`, `journals`, `monitoring`, `qr`, `staff`).
- Секреты — `platformSetting`, AES-256-GCM ключом `VIDEO_ENCRYPTION_KEY`; без ключа подключение YouTube и выдача токена агента отказывают с понятной ошибкой.
- YouTube OAuth redirect: `https://wesetup.ru/api/root/weekly-video/youtube/oauth`; scopes `youtube.upload youtube.readonly`; PKCE + одноразовый state.
- Файлы — приватное хранилище `privateMediaDir()`, путь `weekly-video/<id>.mp4` и `weekly-video/<id>.jpg`; загрузка с агента частями ≤ 4 МБ; опубликованные файлы старше 8 недель удаляются.
- Любой видимый текст UI — через `src/i18n/messages/{ru,en,uz}.json` (namespace `weeklyVideo`) + `npm run i18n:types`, в одном коммите.
- `/root/*` и `/api/root/*` — `requireRoot()`; агентские маршруты — только bearer-токен агента.
- Тесты: `node --import tsx --test <file>`; гейт — `npm run test:changed`, `npm run typecheck`. Полный `npm test` не запускать вручную.
- Доставка — в `master` через PR (правила `AGENTS.md`), в PR указать: новая таблица `WeeklyVideo` (`prisma db push`), env `VIDEO_ENCRYPTION_KEY`.

## Review Focus

1. Агент упал посреди рендера/загрузки файла → через 15 мин аренда истекает, задание снова доступно, недокачанный `.part` перезаписывается, а не склеивается со старым. (Task 3: тест `claim после истечения аренды` и `chunk с offset ≠ размеру .part отклоняется`.)
2. Root правит название/описание после рендера и жмёт «Опубликовать» → на площадки уходит отредактированный текст, ролик не пересобирается. (Task 2: тест `editFields не меняет статус review`.)
3. YouTube принял ролик, но ответ потерян → «Возобновить» восстанавливает `videoId` из сессии без повторной загрузки. (Task 6: тест `transfer: сессия уже завершена → complete без PUT байтов`.)
4. Нажали «Опубликовать» дважды / во второй вкладке → вторая попытка не запускает вторую загрузку. (Task 2: тест `publish из publishing — no-op`.)
5. Новый Google-проект без аудита → ролик загружен приватным; это не ошибка, в UI ссылка «откройте в Studio». (Task 6: тест `privacyOutcome(requested public, got private) = "forced-private"`.)

---

### Task 1: Ядро домена — расписание, темы, сценарий

**Files:**
- Create: `src/lib/weekly-video/schedule.ts`, `src/lib/weekly-video/topics.ts`, `src/lib/weekly-video/script.ts`
- Test: `src/lib/weekly-video/weekly-video.test.ts`

**Interfaces:**
- Produces:
  - `videoWeekKey(now: Date): string | null` — понедельник недели по МСК `YYYY-MM-DD`, если сейчас ≥ понедельник 08:00 МСК этой недели; иначе `null` (воскресенье и понедельник до 08:00 → `null`).
  - `type VideoTopic = { key: string; title: string; angle: string; screens: ScreenKey[] }`; `VIDEO_TOPICS: VideoTopic[]` (12–16 тем, см. спеку п.2).
  - `pickTopic(published: Array<{ topicKey: string; publishedAt: Date }>): VideoTopic` — тема, ни разу не публиковавшаяся, по порядку списка; если все были — с самой ранней последней публикацией.
  - `SCREEN_KEYS = ["dashboard","grid","inspection","journals","monitoring","qr","staff"] as const`, `type ScreenKey`.
  - `SLIDE_KINDS = ["hook","problem","feature","how","proof","cta"] as const`.
  - `videoScriptSchema` (zod): `title` 10–100, `description` 50–5000, `tags` 3–15 строк ≤ 30, `slides` 6–9 элементов `{ kind, heading ≤ 70, body? ≤ 220, bullets? ≤ 4×≤ 60, stat? ≤ 12, screen?: ScreenKey, say 20–400 }`; первый слайд `hook`, последний `cta`.
  - `type VideoScript = z.infer<typeof videoScriptSchema>`.
  - `parseVideoScript(raw: string): { ok: true; script: VideoScript } | { ok: false; error: string }` — вырезает JSON из ```-блока или первого `{…}`.
  - `buildScriptInstructions(): string` и `buildScriptInput(topic: VideoTopic, facts: VideoFacts): string`; `type VideoFacts = { trialDays: number; siteUrl: string; plans: Array<{ name: string; price: string }>; features: string[] }`.
  - `withUtm(description: string, weekKey: string): string` — добавляет `https://wesetup.ru/?utm_source=video&utm_medium=youtube&utm_campaign=weekly-<weekKey>` если ссылки на wesetup.ru нет.

- [ ] **Step 1: Write the failing tests**

```ts
const msk = (v: string) => new Date(`${v.replace(" ", "T")}:00+03:00`);
test("неделя: с понедельника 08:00 МСК", () => {
  assert.equal(videoWeekKey(msk("2026-12-14 07:59")), null);
  assert.equal(videoWeekKey(msk("2026-12-14 08:00")), "2026-12-14");
  assert.equal(videoWeekKey(msk("2026-12-19 23:00")), "2026-12-14");
  assert.equal(videoWeekKey(msk("2026-12-20 12:00")), null); // воскресенье
});
test("тема: сначала неопубликованные, потом самая давняя", () => {
  assert.equal(pickTopic([]).key, VIDEO_TOPICS[0].key);
  const all = VIDEO_TOPICS.map((t, i) => ({ topicKey: t.key, publishedAt: new Date(2026, 0, 1 + i) }));
  assert.equal(pickTopic(all).key, VIDEO_TOPICS[0].key);
  assert.equal(pickTopic(all.slice(0, 1)).key, VIDEO_TOPICS[1].key);
});
test("сценарий: валидный JSON в ```-блоке принимается", () => { /* фикстура: hook…cta, 6 слайдов */ });
test("сценарий: неизвестный screen отклоняется", () => { /* screen: "billing" → ok:false, error содержит "screen" */ });
test("сценарий: первый не hook / последний не cta отклоняется", () => {});
test("сценарий: 10 слайдов отклоняется", () => {});
test("withUtm: добавляет ссылку один раз", () => {
  assert.match(withUtm("Текст", "2026-12-14"), /utm_campaign=weekly-2026-12-14/);
  assert.equal(withUtm("см. https://wesetup.ru/", "2026-12-14"), "см. https://wesetup.ru/");
});
test("инструкция запрещает выдумывать и перечисляет ключи экранов", () => {
  const s = buildScriptInstructions();
  for (const k of SCREEN_KEYS) assert.ok(s.includes(k));
  assert.match(s, /только.*факт/i);
});
```

- [ ] **Step 2:** `node --import tsx --test src/lib/weekly-video/weekly-video.test.ts` → FAIL (модули не найдены).
- [ ] **Step 3:** реализовать три файла. Время МСК — через `moscowDateKey` из `src/lib/channel-autopost/topics.ts` и фиксированный +03:00. Инструкция: роль «сценарист коротких обзоров B2B-сервиса», аудитория — владелец/управляющий/технолог заведения общепита, тон спокойный и предметный, без обещаний «гарантируем отсутствие штрафов», цифры и цены — только из фактов, `say` — разговорная речь для озвучки (числа словами не обязательно), ответ — только JSON по схеме.
- [ ] **Step 4:** тесты → PASS.
- [ ] **Step 5:** commit `feat(weekly-video): schedule, topics and script schema`.

---

### Task 2: Модель и сервис выпуска (сервер)

**Files:**
- Modify: `prisma/schema.prisma` (модель `WeeklyVideo` после `WeeklyIssue`)
- Create: `src/lib/weekly-video/state.ts` (чистые переходы), `src/lib/weekly-video/facts.server.ts`, `src/lib/weekly-video/service.server.ts`
- Modify: `src/app/api/cron/max-channel/route.ts` (вызов `runWeeklyVideoTick()` в том же стиле `.catch`, ключ ответа `video`)
- Test: `src/lib/weekly-video/state.test.ts`

**Interfaces:**
- Consumes: Task 1 целиком; `startTextJob`/`readTextJob` (`src/lib/codex-gateway.ts`); `notifyPlatformAdmin(text, { kind: "weekly-video", dedupeKey })`.
- Produces:
  - Модель `WeeklyVideo` — поля по спеке «Данные» плюс `voiced Boolean @default(true)`, `publishedAt DateTime?`, `fileSha256 String?`; `status` ∈ `queued | script | render | rendering | review | publishing | published | failed | cancelled`; `youtube Json?`/`rutube Json?` типа `PlatformState = { status: "idle"|"queued"|"uploading"|"uncertain"|"processing"|"published"|"forced-private"|"needs-login"|"failed"; videoId?: string; url?: string; uploadUri?: string; error?: string }`.
  - `state.ts`: `type VideoAction = "build-now"|"new-script"|"rebuild"|"cancel"|"publish"|"edit-fields"`; `canApply(status: string, action: VideoAction): boolean`; `nextStatusAfter(action, status): string`; `overallStatus(youtube: PlatformState|null, rutube: PlatformState|null): "publishing"|"published"|"review"` (published — когда каждая подключённая площадка `published`/`forced-private`).
  - `service.server.ts`:
    - `readVideoSettings(): Promise<{ enabled: boolean }>` / `saveVideoSettings(patch)` — ключ `channels.weeklyVideo`, по умолчанию `enabled: false` (включает root после подключения агента).
    - `runWeeklyVideoTick(now = new Date()): Promise<{ active: number }>` — создаёт выпуск недели (`videoWeekKey`), ставит/читает text job, при валидном сценарии → `render`; при 3 неудачах → `failed` + уведомление; `rendering` с истёкшей арендой → `render`; `render` дольше 24 ч → уведомление «агент не в сети» (dedupe по id).
    - `buildVideoNow()`, `videoAction(id: string, action: VideoAction, actorId: string)`, `editVideoFields(id, { title?, description?, tags?, slides? }): Promise<WeeklyVideoView>` (правка `slides` только текстовых полей; статус не меняется; для применения слайдов нужен `rebuild`).
    - `loadWeeklyVideoView(): Promise<{ settings; current: WeeklyVideoView | null; past: WeeklyVideoView[]; agentSeenAt: string | null; youtube: YoutubeConnectionView; rutube: { loggedIn: boolean | null; checkedAt: string | null } }>`.

- [ ] **Step 1: failing tests** в `state.test.ts`:

```ts
test("publish только из review", () => {
  assert.equal(canApply("review", "publish"), true);
  assert.equal(canApply("publishing", "publish"), false); // двойной клик — no-op
  assert.equal(canApply("rendering", "publish"), false);
});
test("edit-fields не меняет статус review", () => {
  assert.equal(nextStatusAfter("edit-fields", "review"), "review");
});
test("rebuild → render, new-script → script, cancel из published запрещён", () => {
  assert.equal(nextStatusAfter("rebuild", "review"), "render");
  assert.equal(nextStatusAfter("new-script", "failed"), "script");
  assert.equal(canApply("published", "cancel"), false);
});
test("итог публикации", () => {
  assert.equal(overallStatus({ status: "published" }, { status: "forced-private" }), "published");
  assert.equal(overallStatus({ status: "published" }, { status: "uploading" }), "publishing");
  assert.equal(overallStatus({ status: "published" }, null), "published"); // Rutube не подключён
  assert.equal(overallStatus({ status: "failed" }, { status: "published" }), "review"); // можно повторить упавшую
});
```

- [ ] **Step 2:** запустить → FAIL.
- [ ] **Step 3:** реализовать `state.ts`, модель, `facts.server.ts` (`collectVideoFacts(): Promise<VideoFacts>` из `TRIAL_DAYS`, `src/lib/tariff-plans`, фичи — краткие строки из лендинга по образцу `weekly-issue/facts.server.ts`), `service.server.ts`, вызов в кроне. `npx prisma generate`.
- [ ] **Step 4:** тесты → PASS; `npm run typecheck` → 0 ошибок.
- [ ] **Step 5:** commit `feat(weekly-video): model, state machine and weekly tick`.

---

### Task 3: API агента — токен, аренда, загрузка файла, отчёты

**Files:**
- Create: `src/lib/weekly-video/crypto.server.ts`, `src/lib/weekly-video/agent.server.ts`, `src/lib/weekly-video/chunks.ts`
- Create routes: `src/app/api/weekly-video/agent/claim/route.ts` (POST), `.../agent/heartbeat/route.ts` (POST), `.../agent/file/route.ts` (PUT), `.../agent/done/route.ts` (POST), `.../agent/rutube/route.ts` (POST: claim + report)
- Test: `src/lib/weekly-video/agent.test.ts`

**Interfaces:**
- Produces:
  - `seal(value: unknown): string` / `unseal<T>(sealed: string): T` — AES-256-GCM, ключ `sha256(VIDEO_ENCRYPTION_KEY + ":weekly-video")`; нет env → `throw Error("Не задан VIDEO_ENCRYPTION_KEY")`.
  - `issueAgentToken(actorId): Promise<string>` (хэш в `platformSetting` `weeklyVideo.agentHash`), `checkAgent(request: Request): Promise<boolean>` (timingSafeEqual), отметка `weeklyVideo.agentSeen`.
  - `claimRender(): Promise<{ id; lease: string; script: VideoScript; weekKey; voiceEnabled: boolean } | null>` — атомарно `updateMany where status in ["render"] or (status="rendering" and leaseUntil<now)` → `rendering`, `leaseHash=sha256(lease)`, `leaseUntil=now+15m`.
  - `heartbeat(id, lease, progress: number, message: string)`; `assertLease(id, lease)` → иначе 409.
  - `chunks.ts`: `isClaimable(row: { status: string; leaseUntil: Date | null }, now: Date): boolean` (`render`, или `rendering` с истёкшей арендой); `acceptChunk(partSize: number, offset: number, length: number, total: number): "append" | "restart" | "reject"` — `offset===0` → `restart`; `offset===partSize && offset+length<=total && length<=4*1024*1024` → `append`; иначе `reject`.
  - PUT `/agent/file?id&lease&kind=video|cover&offset&total` — тело ≤ 4 МБ, пишет `weekly-video/<id>.<mp4|jpg>.part`.
  - POST `/agent/done { id, lease, sha256, durationSec, voiced }` — сверяет размер и sha256 `.part`, переименовывает, статус `review`, `notifyPlatformAdmin("Видео недели готово к просмотру: <title>", { kind: "weekly-video", dedupeKey: "weekly-video-review-"+id })`.
  - POST `/agent/rutube { op: "claim" }` → `{ id, lease, title, description, tags, fileName } | null` (выпуски с `rutube.status="queued"`); `{ op: "report", id, lease, state: PlatformState, loggedIn: boolean }`.

- [ ] **Step 1: failing tests:**

```ts
test("chunk: 0 — заново, продолжение — дописать, разрыв — отказ", () => {
  assert.equal(acceptChunk(0, 0, 100, 1000), "restart");
  assert.equal(acceptChunk(5_000_000, 0, 100, 9_000_000), "restart");
  assert.equal(acceptChunk(100, 100, 100, 1000), "append");
  assert.equal(acceptChunk(100, 300, 100, 1000), "reject");
  assert.equal(acceptChunk(0, 0, 4 * 1024 * 1024 + 1, 9e6), "reject");
  assert.equal(acceptChunk(900, 900, 200, 1000), "reject"); // за пределы total
});
test("seal/unseal туда-обратно и отказ без ключа", () => { /* process.env.VIDEO_ENCRYPTION_KEY = "x".repeat(32) */ });
test("claim после истечения аренды", () => {
  assert.equal(isClaimable({ status: "rendering", leaseUntil: new Date(0) }, new Date()), true);
  assert.equal(isClaimable({ status: "rendering", leaseUntil: new Date(Date.now() + 60_000) }, new Date()), false);
  assert.equal(isClaimable({ status: "render", leaseUntil: null }, new Date()), true);
});
```

- [ ] **Step 2:** FAIL. **Step 3:** реализовать (`isClaimable` — в `chunks.ts`). **Step 4:** PASS + typecheck.
- [ ] **Step 5:** commit `feat(weekly-video): agent API with leases and chunked upload`.

---

### Task 4: Композиция Remotion `ServicePresentation` в стиле референса

Референс владельца (анимации и подача, НЕ цвета): кадры в `.superpowers/sdd/2026-12-11-weekly-service-video/reference-sheet-0.jpg`, `reference-sheet-1.jpg`, `reference-frames/*.jpg` — посмотреть до вёрстки. Приёмы, которые переносим:
- тёмный однотонный фон, сверху крупная белая фраза в 1–2 строки (строчными, жирный гротеск) — это и есть субтитр: текущая фраза озвучки из 3–7 слов, меняется по таймкодам;
- под фразой — схема из небольших тёмных скруглённых UI-карточек с иконкой и подписью, которая достраивается по ходу речи: сетка иконок, чек-лист с галочками, поток со стрелками, цикл по пунктирной окружности, сравнение «было/стало», карточка интерфейса;
- «глянцевые объёмные» иконки (плитка с градиентом, бликом и тенью, глиф lucide), номер главы — квадратный бейдж с цифрой рядом с заголовком;
- появления: blur-in + подъём + лёгкий scale (spring), смена фразы — размытие старой и проявление новой; галочки «зажигаются» зелёным; акцентная кнопка/плашка одного цвета;
- пунктирные соединители, которые прорисовываются.
Цвета и шрифт — бренд WeSetup (Global Constraints), акцент вместо оранжевого — `#a3f7d7`/градиент индиго→фиолетовый; формат остаётся 1920×1080 (схема — по центру, фраза — сверху).

**Files:**
- Modify: `src/lib/weekly-video/script.ts` (поле `visual` и `chapter` у слайда; инструкция ИИ описывает визуалы и ключи иконок), `src/lib/weekly-video/weekly-video.test.ts`
- Create: `src/lib/weekly-video/icons.ts`, `src/lib/weekly-video/timeline.ts`, `remotion/service-presentation.tsx` (+ при необходимости `remotion/service-presentation/*.tsx` по визуалам — один файл на тип визуала)
- Modify: `remotion/Root.tsx` (регистрация с `calculateMetadata` по `timeline`)
- Test: `src/lib/weekly-video/timeline.test.ts`

**Interfaces:**
- Consumes: `VideoScript`, `ScreenKey` (Task 1).
- Produces:
  - `ICON_KEYS` (≈30 ключей предметной области: `journal`, `thermometer`, `fridge`, `sensor`, `qr`, `phone`, `bell`, `alert`, `check`, `cross`, `clock`, `calendar`, `pdf`, `inspector`, `fine`, `staff`, `chef`, `cleaning`, `soap`, `shield`, `chart`, `building`, `network`, `paper`, `pen`, `bot`, `telegram`, `report`, `money`, `rocket`) → lucide-иконка в `icons.ts`; `type IconKey`.
  - В схеме слайда: `chapter?: 1..9`; `visual?: { type: "icons" | "checklist" | "flow" | "cycle" | "compare" | "card" | "screen" | "stat"; items: Array<{ icon: IconKey; label: string ≤ 28; state?: "ok" | "bad" | "neutral" }> (0–6; для `screen`/`stat` — 0) }`. `screen`/`stat` берут существующие поля `screen`/`stat`. `compare` — первая половина items «было», вторая «стало». Неизвестный `icon` → отказ.
  - `type SlideVoice = { audioSrc: string; durationSec: number; words: Array<{ text: string; start: number; end: number }> } | null`.
  - `type PresentationProps = { script: VideoScript; voices: SlideVoice[]; musicSrc: string | null }`.
  - `buildTimeline(voices: SlideVoice[], fps = 30): Array<{ from: number; duration: number }>` — длительность слайда = `ceil((voice ? durationSec + 0.6 : 5) * fps)`, первый слайд + 0.4 с вступления; слайды подряд.
  - `phrases(words, maxWords = 6): Array<{ text: string; start: number; end: number }>` — делит речь на фразы по знакам препинания и не длиннее `maxWords`; без голоса — делит `say` равномерно по длительности слайда.
  - `revealTimes(itemCount: number, slideSec: number): number[]` — моменты появления элементов визуала, равномерно в первые 70 % слайда, первый не раньше 0.3 с.
  - Композиция `id="ServicePresentation"`, 1920×1080, 30 fps; `defaultProps` — демо-сценарий без голоса, где встречается каждый тип визуала.

- [ ] **Step 1: failing tests:**

```ts
test("без голоса — по 5 с", () => {
  assert.deepEqual(buildTimeline([null, null]), [{ from: 0, duration: 162 }, { from: 162, duration: 150 }]);
});
test("с голосом — длительность озвучки + 0.6 с", () => {
  const v = { audioSrc: "a.mp3", durationSec: 4, words: [] };
  assert.equal(buildTimeline([v])[0].duration, Math.ceil(4.6 * 30) + 12);
});
test("фразы: режутся по точке/запятой и не длиннее 6 слов", () => {
  const w = "журналы заполняются сами, а вы только проверяете результат каждый день".split(" ").map((t, i) => ({ text: t, start: i, end: i + 0.9 }));
  const p = phrases(w);
  assert.equal(p[0].text, "журналы заполняются сами,");
  assert.ok(p.every((x) => x.text.split(" ").length <= 6));
  assert.equal(p.at(-1)!.end, w.at(-1)!.end);
});
test("появление элементов — в первые 70 %", () => {
  const t = revealTimes(4, 10);
  assert.equal(t.length, 4); assert.ok(t[0] >= 0.3); assert.ok(t[3] <= 7);
});
test("визуал: неизвестная иконка отклоняется, compare/checklist принимаются", () => { /* через parseVideoScript */ });
```

- [ ] **Step 2:** FAIL. **Step 3:** схема + `icons.ts` + `timeline.ts`; затем композиция. Перед вёрсткой прочитать `prompt-guide/docs/motion-graphics-claude-remotion-guide.md` и `remotion/daily-tip.tsx` (приёмы spring/blur уже есть). Логотип WeSetup в углу (`public/brand`), тонкая прогресс-полоса снизу, CTA-слайд: `wesetup.ru` крупно + QR. `<Audio>` голоса и `musicSrc` (громкость 0.08).
- [ ] **Step 4:** тесты PASS; отрендерить стоп-кадры для каждого типа визуала: `npx remotion still remotion/index.ts ServicePresentation <out>/f<N>.png --frame=<N>` (кадры середины каждого слайда демо) и короткий MP4 `npx remotion render remotion/index.ts ServicePresentation <out>/demo.mp4 --frames=0-299` — сложить пути в отчёт, сравнить с референсом и поправить явные расхождения (наложения, обрезанный текст, пустые кадры).
- [ ] **Step 5:** commit `feat(weekly-video): ServicePresentation composition`.

---

### Task 5: Локальный агент — озвучка, рендер, отправка файла

**Files:**
- Create: `scripts/weekly-video/voice.ts` (общая логика из `scripts/landing-video/voice.mjs`: curl через прокси, кэш по хэшу, таймкоды слов), `scripts/weekly-video/render.ts`, `scripts/weekly-video/agent.ts`, `scripts/weekly-video/install-agent.ps1`
- Modify: `package.json` scripts: `"video:agent": "tsx scripts/weekly-video/agent.ts"`
- Test: `scripts/weekly-video/agent-config.test.ts` (запуск `node --import tsx --test`)

**Interfaces:**
- Consumes: агентские маршруты (Task 3), `PresentationProps`/`buildTimeline` (Task 4).
- Produces:
  - Конфиг `%LOCALAPPDATA%/WeSetup/VideoAgent/agent.json`: `{ siteUrl: string; token: string; pollSeconds: number; envFile: string; workDir: string }`; `parseAgentConfig(raw: unknown): AgentConfig` (zod; `siteUrl` только `https://wesetup.ru` или `http://localhost:*`).
  - `synthSlides(slides: VideoScript["slides"], opts): Promise<SlideVoice[]>` — MP3 в `workDir/voice/<sha>.mp3`, нет ключа/ошибка кредитов → массив `null` и `voiced=false`.
  - `renderVideo(props: PresentationProps, outDir): Promise<{ mp4: string; cover: string; durationSec: number }>` — bundle один раз за процесс, CRF 23, обложка — кадр 20.
  - `agent.ts`: цикл (`--once` для теста): claim render → heartbeat каждые 30 с → voice → render → PUT файлов частями 4 МБ → done; затем rutube-очередь (Task 7). MP4 остаётся в `workDir/videos/<id>.mp4` для Rutube. Лог `workDir/agent.log`. Токен не печатается.
  - `install-agent.ps1 -ConfigPath <json>` — копирует конфиг, создаёт задачу планировщика `WeSetupVideoAgent` при входе пользователя (`npx tsx` из корня репозитория `D:/www/Wesetup.ru`), без прав администратора; ASCII-only (как `wesetup-worker.ps1`).

- [ ] **Step 1: failing test:** `parseAgentConfig` отклоняет `siteUrl: "https://evil.example"` и пустой токен, принимает валидный.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать. **Step 4:** PASS; локальная проверка: dev-сервер + `npm run video:agent -- --once` на выпуске, созданном `buildVideoNow()` с фикстурой сценария → в админке статус `review`, MP4 проигрывается.
- [ ] **Step 5:** commit `feat(weekly-video): local render agent with voice-over`.

---

### Task 6: YouTube — подключение и загрузка с сервера

**Files:**
- Create: `src/lib/weekly-video/youtube-upload.ts` (порт `D:/www/yesbeat-admin/src/lib/smm/youtube-upload.ts` + его тесты из `youtube.test.ts`), `src/lib/weekly-video/youtube.server.ts`
- Create routes: `src/app/api/root/weekly-video/youtube/route.ts` (POST client id/secret, DELETE отключить, GET начать OAuth → redirect), `src/app/api/root/weekly-video/youtube/oauth/route.ts` (callback)
- Test: `src/lib/weekly-video/youtube.test.ts`

**Interfaces:**
- Consumes: `seal/unseal` (Task 3), `WeeklyVideo.youtube` (Task 2).
- Produces:
  - `transferYoutube(options)` — как в yesbeat (сначала `bytes */size`, затем куски 8 МБ).
  - `privacyOutcome(requested: "public", got: string | undefined): "published" | "forced-private"`.
  - `youtubeConnection(): Promise<YoutubeConnectionView>` (`{ configured; connected; channelTitle; channelId; redirectUri }`), `saveYoutubeClient`, `youtubeAuthorizeUrl(state, verifier)`, `finishYoutubeOAuth(code, verifier)`, `disconnectYoutube()`.
  - `uploadToYoutube(videoId: string): Promise<void>` — `snippet { title, description, tags, categoryId: "28", defaultLanguage: "ru" }`, `status { privacyStatus: "public", selfDeclaredMadeForKids: false }`; `uploadUri` пишется в `youtube` до первого PUT; ошибка при наличии `uploadUri` → `uncertain`, без него → `failed`.
  - Запускается из `videoAction(...,"publish")` (не дожидаясь в HTTP-запросе: статус `uploading`, сама загрузка — в следующем тике крона) и «Возобновить» (`resume-youtube` добавить в `VideoAction`).

- [ ] **Step 0:** с прода проверить доступность: `curl -sS -o /dev/null -w "%{http_code}" https://www.googleapis.com/discovery/v1/apis` (через plink, см. память). Если не 200 — остановиться и сообщить владельцу (нужен прокси), не обходить молча.
- [ ] **Step 1: failing tests** — перенести из yesbeat `youtube.test.ts` кейсы восстановления: `сессия уже завершена → complete без PUT байтов`, `частичная загрузка продолжается с подтверждённого байта`, `неверный Range → ошибка`; плюс `privacyOutcome("public","private") === "forced-private"`, `privacyOutcome("public","public") === "published"`.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать. **Step 4:** PASS + typecheck.
- [ ] **Step 5:** commit `feat(weekly-video): YouTube OAuth and resumable upload`.

---

### Task 7: Rutube через api-anything (на этом ПК)

**Files:**
- Create: `C:/www/api-anything/sites/rutube.json` (вне репозитория — снятые операции, без кук), `scripts/weekly-video/rutube.ts`
- Modify: `scripts/weekly-video/agent.ts` (очередь Rutube)
- Test: `scripts/weekly-video/rutube.test.ts` (на записанных фикстурах ответов, без сети)

**Interfaces:**
- Consumes: `/agent/rutube` (Task 3), локальный MP4 (Task 5).
- Produces:
  - `rutubeStatus(): Promise<{ loggedIn: boolean }>`, `findVideoByTitle(title): Promise<{ id; url } | null>`, `uploadVideo(file, { title, description, tags }): Promise<{ id; url }>`, `setThumbnail(id, jpg)`, `processingState(id): Promise<"processing" | "ready" | "failed">`.
  - Ошибка api-anything `class: "auth"` → `PlatformState.status = "needs-login"`, без повторов.

- [ ] **Step 1:** владелец выполняет `C:\www\api-anything\api-anything.cmd login rutube --window` под аккаунтом канала WeSetup (пароль в чат не передаётся).
- [ ] **Step 2:** снять с studio.rutube.ru операции: список своих видео (поиск по названию), создание загрузки + передача файла (как делает фронтенд студии — частями), правка метаданных, обложка, статус обработки. Писать операции по `C:/www/api-anything/references/authoring.md` и `references/writes.md`; запись — только на тестовом ролике со скрытым доступом, после — удалить его в студии.
- [ ] **Step 3: failing tests** на фикстурах: `findVideoByTitle` находит точное совпадение и игнорирует похожее; `auth`-ошибка → `needs-login`.
- [ ] **Step 4:** реализовать `rutube.ts` поверх `callOperation`/`loadSiteSpec`; если передача файла через api-anything невозможна — запасной путь из спеки (загрузка по ссылке в студии на подписанную ссылку сервера) и сообщить владельцу.
- [ ] **Step 5:** PASS; commit `feat(weekly-video): Rutube publishing via api-anything`.

---

### Task 8: Админка — вкладка «Видео»

**Files:**
- Create: `src/app/root/max-channel/video-panel.tsx`, `src/app/api/root/weekly-video/route.ts` (GET view, PATCH settings, POST build-now), `src/app/api/root/weekly-video/[id]/route.ts` (PATCH поля, POST `{ action }`), `src/app/api/root/weekly-video/[id]/file/route.ts` (GET MP4/JPG с Range, только root), `src/app/api/root/weekly-video/agent-config/route.ts` (POST → JSON-файл конфигурации агента с новым токеном)
- Modify: `src/app/root/max-channel/page.tsx` (загрузить `loadWeeklyVideoView()`, панель рядом с `WeeklyPanel`, namespace `weeklyVideo` в `DomainMessagesBoundary`), `src/i18n/messages/{ru,en,uz}.json`, `message-contract.d.ts` (через `npm run i18n:types`)
- Test: `src/lib/weekly-video/view.test.ts` для `videoViewModel(row)` (чистое преобразование: подписи статусов → ключи i18n, ссылки площадок)

**Interfaces:**
- Consumes: всё из Tasks 2, 3, 6.
- Produces: панель — карточка текущего выпуска (статус, прогресс агента, плеер `<video src="/api/root/weekly-video/<id>/file?kind=video">`, обложка, поля названия/описания/тегов с сохранением, список слайдов с правкой текстов, кнопки «Опубликовать» (ConfirmDialog), «Пересобрать», «Новый сценарий», «Отменить»; по площадкам — статус, ссылка, «Возобновить»/«Повторить»), блок подключений (YouTube: Client ID/Secret, «Подключить канал», статус; Rutube: «вход выполнен/нужен вход» по отчёту агента + команда для входа; агент: «был в сети …», «Скачать конфигурацию агента»), выключатель «Собирать каждую неделю», история прошлых выпусков. Стиль — константы `CARD`/`BTN_*` как в `weekly-panel.tsx`.

- [ ] **Step 1: failing test** `videoViewModel`: `forced-private` → ключ `weeklyVideo.platform.forcedPrivate` и ссылка `https://studio.youtube.com/video/<id>/edit`; `needs-login` → `weeklyVideo.platform.needsLogin`.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать; тексты во всех трёх словарях; `npm run i18n:types`. **Step 4:** PASS, typecheck, `npm run lint` по изменённым файлам; открыть `/root/max-channel` локально и пройти: собрать → (агент `--once`) → просмотр → правка названия → видео проигрывается.
- [ ] **Step 5:** commit `feat(weekly-video): admin video panel`.

---

### Task 9: Очистка, документация, сквозная проверка, доставка

**Files:**
- Modify: `src/lib/weekly-video/service.server.ts` (`purgeOldVideoFiles(now)`: опубликованные > 56 дней — удалить MP4/JPG, `videoPath=null`; вызывать из тика раз в сутки), `scripts/weekly-video/agent.ts` (удалять локальные MP4 выпусков в `published`/`cancelled` старше 14 дней)
- Create: `docs/weekly-video.md` (настройка: `VIDEO_ENCRYPTION_KEY`, Google-проект и redirect URI, перевод в Production и аудит YouTube API, вход в Rutube, установка агента, что делать при `uncertain`/`needs-login`)
- Test: в `state.test.ts` — `shouldPurge({ status: "published", publishedAt }, now)` на границе 56 дней.

- [ ] **Step 1:** failing test `shouldPurge` → FAIL → реализовать → PASS.
- [ ] **Step 2:** сквозной прогон локально: реальный сценарий из ProjectsFlow (dev с `CODEX_GATEWAY_TOKEN`), голос ElevenLabs, рендер, просмотр в админке. Публикацию на реальные каналы — только после «да» владельца на конкретный ролик.
- [ ] **Step 3:** `npm run typecheck`, `npm run test:changed` (изменён `schema.prisma` → гейт сам перейдёт в полный режим) → зелёные.
- [ ] **Step 4:** commit, `git fetch origin master` и merge в ветку, PR в `master` с описанием деплоя (новая таблица `WeeklyVideo`, env `VIDEO_ENCRYPTION_KEY`, выключатель по умолчанию выключен), merge после зелёных проверок.
