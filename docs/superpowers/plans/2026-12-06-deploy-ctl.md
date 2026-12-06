# Выкат: GitHub запускает, сервер выполняет — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** перенести серверную часть выката из `deploy.yml` в `scripts/deploy/run.sh` + `ctl.sh`, чтобы GitHub
запускал выкат коротким SSH-вызовом и следил за ним, переживая обрывы SSH; упростить агента выката.

**Architecture:** каталог состояния `~/.wesetup-deploy/<sha>/` (архив, скрипты коммита, лог, статус, pid);
замок — каталог с pid; `run.sh` — дословный перенос шагов 1–3 (фазы setup/build/release); `ctl.sh` —
start/follow/status; `deploy.yml` — upload кладёт архив в каталог коммита, deploy = start + follow с повторами.

**Tech Stack:** bash, GitHub Actions (appleboy/ssh-action, scp-action), node:test + tsx, user-systemd.

**Spec:** `docs/superpowers/specs/2026-12-06-deploy-ctl-design.md`

## Global Constraints

- Поведение выката — как в `deploy.yml` 4a445354 + `fix/deploy-oom-guard`: перенос, не переписывание.
- Сборка только через `scripts/build-capped.sh` (`BUILD_UNIT=wesetup-build`, `BUILD_MEMORY_MAX=24G`); куча
  `--max-old-space-size=16384`; webpack (`npm run build`).
- `DEPLOY_HOME` по умолчанию `$HOME/.wesetup-deploy`; `APP_DIR` по умолчанию
  `/var/www/wesetupru/data/www/wesetup.ru/app`.
- Замок — каталог `$DEPLOY_HOME/lock.d` (`owner`, `pid`), не `flock`; `setsid` — только если есть.
- Таймаут сборки `BUILD_TIMEOUT=1800` секунд — `RuntimeMaxSec` scope'а.
- Тесты должны проходить в Git Bash на Windows (нет `flock`, `setsid`) и на Linux в CI.

## Review Focus

- Обрыв SSH посреди `follow` → повторный `follow` печатает лог с начала и даёт тот же код выхода.
- Перезагрузка посреди выката (`status=running`, процесс мёртв) → `follow` = `failed:aborted`, код 1;
  `start` того же SHA запускает заново.
- Два разных SHA подряд → второй `queued`, стартует после освобождения замка.
- Повтор упавшего SHA из GitHub (Re-run) → `start` перезапускает; агент упавший SHA не трогает.
- `run.sh` получил SIGTERM → scope сборки погашен, `status=failed:<фаза>`, замок снят.

---

### Task 1: `scripts/deploy/ctl.sh` — start / follow / status

**Files:**
- Create: `scripts/deploy/ctl.sh`
- Test: `src/lib/deploy-ctl.test.ts`

**Interfaces:**
- Consumes: `run.sh <sha>` рядом (`$(dirname ctl.sh)/run.sh`), переопределяется `DEPLOY_RUN_SCRIPT`.
- Produces: `ctl.sh start <sha>` (код 0, «запущен»/«уже идёт»/«уже выкачен»), `ctl.sh follow <sha>`
  (0 — success, 1 — failed/aborted, 2 — нет статуса), `ctl.sh status <sha>`; файлы
  `$DEPLOY_HOME/<sha>/{log,status,pid}`, `$DEPLOY_HOME/lock.d/{owner,pid}`; переменная `DEPLOY_LOCK_WAIT`
  (секунды, по умолчанию 2700).

- [ ] **Step 1: тесты** (поддельный `run.sh`: пишет в stdout строки и выходит с кодом из env `FAKE_RC`,
  спит `FAKE_SLEEP`):
  - `start` → `status` идёт `queued`→`running`→`success`, `follow` печатает строки поддельного выката, код 0;
  - `FAKE_RC=1` → `status=failed:run`… (фаза, которую пишет run.sh; поддельный пишет `failed:fake`),
    `follow` код 1;
  - повторный `start` того же SHA, пока идёт, — «уже идёт», второй процесс не стартует (лог без дублей);
  - `start` при `status=success` — «уже выкачен», выкат не запускается;
  - `status=running` с pid несуществующего процесса → `follow` код 1 и `failed:aborted`; `start` — запускает;
  - SHA B при идущем A → `status(B)=queued`, после конца A — `success`;
  - `follow` дважды подряд после конца — одинаковый вывод и код;
  - `follow` без статуса — код 2.
- [ ] **Step 2:** `node --import tsx --test src/lib/deploy-ctl.test.ts` → FAIL (нет скрипта).
- [ ] **Step 3: реализовать `ctl.sh`.** Отвязанный процесс: `setsid nohup bash ctl.sh _worker <sha>` (без
  `setsid` — `nohup … &`); `_worker`: ждёт замок (`mkdir lock.d`; занят — если pid в `lock.d/pid` жив; мёртв
  — снять), пишет `pid`, `status=running`, запускает `run.sh <sha> >> log 2>&1`; `run.sh` сам пишет
  `status`; если `run.sh` вышел, не записав конечный статус, — `failed:run`; снимает замок (trap EXIT).
- [ ] **Step 4:** тесты → PASS.
- [ ] **Step 5: commit** `feat(deploy): ctl.sh — запуск выката отдельным процессом и слежение`.

### Task 2: `scripts/deploy/run.sh` — фазы setup / build / release

**Files:**
- Create: `scripts/deploy/run.sh`
- Modify: `scripts/build-capped.sh` (`-p RuntimeMaxSec=$BUILD_TIMEOUT -p TimeoutStopSec=30s`)
- Test: `src/lib/deploy-run.test.ts`; перевод на `run.sh`: `src/lib/deploy-build-memory.test.ts`,
  `src/lib/crm/rop.test.ts`, `src/lib/inherited-org-brand.test.ts`, `src/lib/office-journals.test.ts`,
  `src/lib/organization-office.test.ts`, `src/lib/platform-access-notice.test.ts`,
  `src/lib/platform-roles.test.ts`, структурные тесты из `src/lib/deploy-agent.test.ts`

**Interfaces:**
- Consumes: `$DEPLOY_HOME/<sha>/deploy.tar`; `scripts/build-capped.sh`.
- Produces: `run.sh <sha>`: пишет `$DEPLOY_HOME/<sha>/status` = `success` | `failed:setup|build|release`;
  маркеры `=== [setup|build|release] ===`; `DEPLOY_PHASES` (по умолчанию `setup build release`) — для
  песочницы.

- [ ] **Step 1: тесты** — структура `run.sh`: три фазы в порядке; тело фазы `setup` содержит
  `Incremental source sync`, `--exclude='.build-oom'`, `WEBPACK_CACHE_MAX_MB=8192`, архив из
  `$DEPLOY_HOME/$SHA/deploy.tar`; `build` — `export NODE_OPTIONS=…16384` до обеих
  `bash scripts/build-capped.sh npm run build > .build(-rebuild)?.log`, нет `setsid`/`disown`/`kill -9`,
  перенос чанков `cp -rnp` только `-mtime -3`; `release` — без `NODE_OPTIONS`, сиды и кроны в прежнем
  порядке (существующие проверки, перенаправленные с `deploy.yml` на `run.sh`); trap гасит
  `wesetup-build.scope`; `bash -n` проходит. Поведенческий: `DEPLOY_PHASES=` (пусто) → `status=success`;
  фаза, падающая на заглушке, → `failed:<фаза>`.
- [ ] **Step 2:** тесты → FAIL.
- [ ] **Step 3: перенести тела шагов 1/3–3/3 из `deploy.yml` в функции `phase_setup`, `phase_build`,
  `phase_release`** — дословно; убрать `deploy_lock_acquire`, `${{ … }}` (→ `$APP_DIR`, `$SHA`),
  `setsid`/poll-цикл фазы build (сборка на переднем плане); `BUILD_TIMEOUT` в `build-capped.sh`.
- [ ] **Step 4:** все перечисленные тесты → PASS.
- [ ] **Step 5: commit** `feat(deploy): run.sh — серверная часть выката из deploy.yml в скрипт`.

### Task 3: `deploy.yml` — upload в каталог коммита, deploy = start + follow

**Files:**
- Modify: `.github/workflows/deploy.yml`
- Test: `src/lib/deploy-workflow.test.ts`

**Interfaces:**
- Consumes: `ctl.sh start|follow` (Task 1), архив в `$DEPLOY_HOME/<sha>/deploy.tar`.
- Produces: job `deploy` без шагов 1/3–3/3; env `DEPLOY_HOME: /var/www/wesetupru/data/.wesetup-deploy`.

- [ ] **Step 1: тесты:** нет `Deploy step 1/3|2/3|3/3`; upload пишет в
  `${{ env.DEPLOY_HOME }}/${{ github.sha }}/deploy.tar` (скачивание и SCP); шаг Start распаковывает
  `scripts/deploy` из архива и зовёт `ctl.sh start`, есть повтор с ожиданием порта; Follow —
  `ctl.sh follow`, `command_timeout: 50m`, ≥ 2 повтора по `outcome == 'failure'`; YAML парсится.
- [ ] **Step 2:** → FAIL. **Step 3:** правка workflow. **Step 4:** → PASS.
- [ ] **Step 5: commit** `feat(deploy): GitHub запускает выкат на сервере и следит за ним`.

### Task 4: агент выката — по локальному статусу

**Files:**
- Modify: `scripts/deploy-agent.mjs`, `src/lib/deploy-agent.test.ts`, `docs/deploy-agent.md`

**Interfaces:**
- Consumes: `$DEPLOY_HOME/<sha>/status`, `ctl.sh start` (Task 1), `scripts/deploy-tarball.sh`.
- Produces: `decide({ now, master, serving, compare, status, state })` →
  `{ action: "idle"|"wait"|"skip"|"deploy", reason, state, notify? }`; `readStatus(deployHome, sha)`.

- [ ] **Step 1: тесты decide:** up_to_date → idle; `running`/`queued` → wait; `failed:*` → skip + одно
  `notify: "failed"`; `success` при другом сайте → skip + `deployed_but_differs`; behind/diverged → skip +
  notify; < 20 мин → wait `grace`; иначе deploy; повторно после deploy (статус появился) — не deploy.
- [ ] **Step 2:** → FAIL. **Step 3:** переписать `decide`, `main` (скачать → tarball → распаковать
  `scripts/deploy` → `ctl.sh start`), удалить `classifyJobs`, `fetchDeployRun`, `extractStepScript`,
  `renderStepScript`, `runDeploy`, `RETRY_GAP_MS`, `readBuildOom`. **Step 4:** → PASS; docs.
- [ ] **Step 5: commit** `refactor(deploy-agent): решение по статусу выката на сервере`.

### Task 5: проверка на сервере (без влияния на живой сайт)

- [ ] `ctl.sh` под wesetupru в `/tmp`-песочнице: поддельный выкат, обрыв `plink` посреди `follow`,
  повторный `follow` — итог тот же.
- [ ] Песочница приложения (копия без `node_modules`/`.next*`, `node_modules` — ссылка):
  `DEPLOY_PHASES="setup build"` реального `run.sh` для текущего master → `status=success`, пик памяти в логе.
- [ ] `build-capped.sh` с `BUILD_TIMEOUT=5` на `sleep 30` → погашен через ~5 с.
