import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

/**
 * deploy.yml после 06.12.2026: GitHub запускает выкат на сервере коротким
 * SSH-вызовом и следит за ним (scripts/deploy/ctl.sh); серверная часть —
 * scripts/deploy/run.sh. Спека: docs/superpowers/specs/2026-12-06-deploy-ctl-design.md.
 */

const WORKFLOW = fs.readFileSync(path.join(process.cwd(), ".github/workflows/deploy.yml"), "utf8");

/** Шаги job'а: { name, text } по строкам «- name:» с отступом шагов job'а. */
function steps(job: string) {
  const start = WORKFLOW.indexOf(`\n  ${job}:\n`);
  assert.ok(start >= 0, `нет job ${job}`);
  const rest = WORKFLOW.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9_-]*:\n/);
  const body = next >= 0 ? rest.slice(0, next + 1) : rest;
  return body
    .split(/\n(?= {6}- name: )/)
    .slice(1)
    .map((text) => ({ name: text.match(/- name: (.+)/)?.[1]?.trim() ?? "", text }));
}

const find = (list: ReturnType<typeof steps>, name: string) => {
  const step = list.find((s) => s.name.startsWith(name));
  assert.ok(step, `нет шага «${name}»`);
  return step;
};

describe("deploy.yml: выгрузка архива", () => {
  const upload = steps("upload");

  it("архив кладётся в каталог выката коммита, а не в APP_DIR; замок при скачивании не нужен", () => {
    assert.match(WORKFLOW, /\n {2}DEPLOY_HOME: \/var\/www\/wesetupru\/data\/\.wesetup-deploy\n/);
    const pull = find(upload, "Server downloads the commit");
    assert.match(pull.text, /"\$\{\{ env\.DEPLOY_HOME \}\}\/\$\{\{ github\.sha \}\}\/deploy\.tar"/);
    assert.doesNotMatch(pull.text, /deploy_lock_acquire|APP_DIR \}\}\/deploy\.tar/);
    for (const name of ["Upload tarball via SCP", "Upload tarball via SCP (retry)"]) {
      const scp = upload.find((s) => s.name === name);
      assert.ok(scp, name);
      assert.match(scp.text, /target: \$\{\{ env\.DEPLOY_HOME \}\}\/\$\{\{ github\.sha \}\}\n/);
    }
    for (const step of upload.filter((s) => s.name.startsWith("Prepare app directory"))) {
      assert.match(step.text, /mkdir -p \$\{\{ env\.APP_DIR \}\} "\$\{\{ env\.DEPLOY_HOME \}\}\/\$\{\{ github\.sha \}\}"/);
    }
  });
});

describe("deploy.yml: выкат = start + follow", () => {
  const deploy = steps("deploy");

  // Ревью 06.12: каталог выката в YAML задан явно, а ctl.sh по умолчанию берёт
  // $HOME/.wesetup-deploy — разойдутся, если у пользователя другой $HOME.
  it("каждый вызов ctl.sh получает DEPLOY_HOME из workflow явно", () => {
    const calls = WORKFLOW.split("\n").filter((line) => /ctl\.sh"? (start|follow|reattach)/.test(line) && !line.trim().startsWith("#"));
    assert.ok(calls.length >= 5, `вызовов ctl.sh: ${calls.length}`);
    for (const line of calls) assert.match(line, /DEPLOY_HOME="\$\{\{ env\.DEPLOY_HOME \}\}" bash /, line.trim());
  });

  it("старых SSH-шагов с bash выката больше нет", () => {
    assert.equal(deploy.filter((s) => /Deploy step \d\/3/.test(s.name)).length, 0);
    const code = WORKFLOW.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n");
    assert.doesNotMatch(code, /deploy_lock_acquire|npm run build|pm2 start/);
  });

  it("start: скрипты выката — из архива этого же коммита; при неудаче — ожидание порта и повтор", () => {
    const start = find(deploy, "Start deploy on server");
    assert.match(start.text, /id: start\n/);
    assert.match(start.text, /continue-on-error: true/);
    assert.match(start.text, /tar -xf "\$D\/deploy\.tar" -C "\$D" --wildcards '\*scripts\/deploy\/\*'/);
    assert.match(start.text, /bash "\$D\/scripts\/deploy\/ctl\.sh" start "\$\{\{ github\.sha \}\}"/);
    const retry = find(deploy, "Start deploy on server (retry)");
    assert.match(retry.text, /if: steps\.start\.outcome == 'failure'/);
    assert.ok(deploy.indexOf(find(deploy, "Wait for SSH before retry (start)")) < deploy.indexOf(retry));
  });

  it("follow: отдельная долгая сессия; оборвалась — до двух переподключений, последнее решает итог job'а", () => {
    const follow = find(deploy, "Follow deploy");
    assert.match(follow.text, /id: follow\n/);
    assert.match(follow.text, /command_timeout: 50m/);
    assert.match(follow.text, /continue-on-error: true/);
    assert.match(follow.text, /ctl\.sh" follow "\$\{\{ github\.sha \}\}"/);
    const again1 = find(deploy, "Follow deploy (reattach 1)");
    assert.match(again1.text, /if: steps\.follow\.outcome == 'failure'/);
    assert.match(again1.text, /id: reattach1\n/);
    assert.match(again1.text, /continue-on-error: true/);
    assert.match(again1.text, /ctl\.sh" reattach "\$\{\{ github\.sha \}\}"/);
    const again2 = find(deploy, "Follow deploy (reattach 2)");
    assert.match(again2.text, /if: steps\.reattach1\.outcome == 'failure'/);
    assert.doesNotMatch(again2.text, /continue-on-error/, "последнее переподключение роняет job — уведомление в Telegram");
    const order = ["Start deploy on server", "Follow deploy", "Follow deploy (reattach 1)", "Follow deploy (reattach 2)", "Notify Yandex & Bing via IndexNow"].map((name) =>
      deploy.findIndex((s) => s.name === name),
    );
    assert.deepEqual([...order].sort((a, b) => a - b), order, "порядок шагов");
  });

  it("job deploy длиннее самого долгого follow, проверка «не откатывать» на месте", () => {
    const head = WORKFLOW.slice(WORKFLOW.indexOf("\n  deploy:\n"), WORKFLOW.indexOf("\n    steps:", WORKFLOW.indexOf("\n  deploy:\n")));
    const minutes = Number(head.match(/timeout-minutes: (\d+)/)?.[1]);
    assert.ok(minutes >= 70, `timeout-minutes ${minutes}`);
    find(deploy, "Не откатывать прод на старый коммит");
  });
});
