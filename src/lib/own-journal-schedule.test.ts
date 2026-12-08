import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  journalTodayStatus,
  ownJournalPath,
  ownJournalReminderMessage,
  ownJournalViolationNotice,
  pickScheduleForRecord,
  scheduleSummary,
  type ScheduleCandidate,
  type ScheduleWords,
} from "@/lib/own-journal-schedule";

const row = (id: string, patch: Partial<ScheduleCandidate> = {}): ScheduleCandidate => ({ id, dueTime: "10:00", status: "pending", mine: false, inArea: false, ...patch });

describe("расписание своего журнала: к какому расписанию относится запись", () => {
  it("своё незакрытое расписание — первым, даже если в области есть раньше по сроку", () => {
    const picked = pickScheduleForRecord([row("area", { inArea: true, dueTime: "08:00" }), row("mine", { mine: true, dueTime: "12:00" })], { manager: true });
    assert.equal(picked, "mine");
  });

  it("среди своих — с более ранним сроком; просроченное тоже берётся", () => {
    const picked = pickScheduleForRecord([row("late", { mine: true, dueTime: "18:00" }), row("early", { mine: true, dueTime: "09:00", status: "overdue" })], { manager: false });
    assert.equal(picked, "early");
  });

  it("закрытое на сегодня и «не в этот день» вторую запись не забирают", () => {
    assert.equal(pickScheduleForRecord([row("done", { mine: true, status: "done" }), row("off", { mine: true, status: "off" })], { manager: false }), null);
  });

  it("руководитель, который не получатель, закрывает расписание своей области; сотрудник — нет", () => {
    const candidates = [row("other"), row("area", { inArea: true })];
    assert.equal(pickScheduleForRecord(candidates, { manager: true }), "area");
    assert.equal(pickScheduleForRecord(candidates, { manager: false }), null);
  });
});

describe("расписание своего журнала: статус сегодня", () => {
  it("худший статус побеждает, срок — самый ранний среди таких", () => {
    const today = journalTodayStatus([
      { status: "done", dueTime: "08:00", active: true },
      { status: "pending", dueTime: "18:00", active: true },
      { status: "pending", dueTime: "12:00", active: true },
    ]);
    assert.deepEqual(today, { status: "pending", dueTime: "12:00" });
    assert.equal(journalTodayStatus([{ status: "overdue", dueTime: "09:00", active: true }, { status: "pending", dueTime: "07:00", active: true }])?.status, "overdue");
  });

  it("всё заполнено — «заполнено»; нет периода или пауза — ничего", () => {
    assert.deepEqual(journalTodayStatus([{ status: "done", dueTime: "10:00", active: true }]), { status: "done", dueTime: "10:00" });
    assert.equal(journalTodayStatus([{ status: "off", dueTime: "10:00", active: true }, { status: "overdue", dueTime: "10:00", active: false }]), null);
    assert.equal(journalTodayStatus([]), null);
  });
});

describe("расписание своего журнала: слова для листа", () => {
  const words: ScheduleWords = {
    daily: (time) => `Каждый день до ${time}`,
    weekly: (weekday, time) => `Раз в неделю (${weekday}) до ${time}`,
    monthly: (day, time) => `Раз в месяц ${day}-го до ${time}`,
  };

  it("одинаковые расписания по точкам — один раз, разные — через «; »", () => {
    const text = scheduleSummary(
      [
        { frequency: "daily", weekday: null, monthDay: null, dueTime: "10:00", active: true },
        { frequency: "daily", weekday: null, monthDay: null, dueTime: "10:00", active: true },
        { frequency: "weekly", weekday: 1, monthDay: null, dueTime: "12:00", active: true },
      ],
      words,
    );
    assert.equal(text, "Каждый день до 10:00; Раз в неделю (1) до 12:00");
  });

  it("пауза и разовое в слова не идут", () => {
    const text = scheduleSummary(
      [
        { frequency: "monthly", weekday: null, monthDay: 5, dueTime: "09:00", active: false },
        { frequency: "once", weekday: null, monthDay: null, dueTime: "09:00", active: true },
      ],
      words,
    );
    assert.equal(text, "");
  });
});

describe("расписание своего журнала: тексты", () => {
  it("напоминание называет журнал и срок, название экранируется", () => {
    const text = ownJournalReminderMessage({ title: "Холод <1>", dueTime: "10:00", overdue: false });
    assert.match(text, /Журнал: Холод &lt;1&gt;/);
    assert.match(text, /до 10:00 нужно сделать запись/);
    assert.match(ownJournalReminderMessage({ title: "Холод", dueTime: "10:00", overdue: true }), /записи ещё нет/);
  });

  it("ссылка на журнал; с заполнением — ?fill=1", () => {
    assert.equal(ownJournalPath("j1"), "/journals/own/j1");
    assert.equal(ownJournalPath("j1", true), "/journals/own/j1?fill=1");
  });
});

describe("расписание своего журнала: сообщение о нарушении", () => {
  const record = { journalId: "j1", title: "Холодильники", status: "completed", completedById: "u-cook", completedByName: "Анна" };
  const violations = [{ title: "Температура, °C", value: "12" }];
  const chief = { id: "u-chief", telegramChatId: "100" };
  const owner = { id: "u-owner", telegramChatId: "200" };

  it("идёт человеку из расписания, а не всем руководителям", () => {
    const notice = ownJournalViolationNotice({ record, violations, reportTo: chief, managers: [chief, owner] });
    assert.ok("send" in notice);
    assert.deepEqual(notice.send, [{ userId: "u-chief", chatId: "100" }]);
    assert.equal(notice.path, "/journals/own/j1");
    assert.match(notice.text, /Нарушение в журнале: Холодильники/);
    assert.match(notice.text, /Заполнил\(а\): Анна/);
    assert.match(notice.text, /• Температура, °C: 12/);
  });

  it("человек не выбран или без Telegram — руководителям области; автору не пишем", () => {
    const toManagers = ownJournalViolationNotice({ record, violations, reportTo: null, managers: [chief, owner, { id: "u-cook", telegramChatId: "300" }] });
    assert.ok("send" in toManagers);
    assert.deepEqual(toManagers.send.map((item) => item.userId), ["u-chief", "u-owner"]);
    const fallback = ownJournalViolationNotice({ record, violations, reportTo: { id: "u-x", telegramChatId: null }, managers: [owner] });
    assert.ok("send" in fallback);
    assert.deepEqual(fallback.send.map((item) => item.userId), ["u-owner"]);
  });

  it("показывает не больше пяти критериев, остальные — числом", () => {
    const many = Array.from({ length: 7 }, (_, index) => ({ title: `Критерий ${index + 1}`, value: "нет" }));
    const notice = ownJournalViolationNotice({ record, violations: many, reportTo: chief, managers: [] });
    assert.ok("send" in notice);
    assert.equal(notice.text.split("\n").filter((line) => line.startsWith("• ")).length, 5);
    assert.match(notice.text, /…и ещё 2/);
  });

  it("нет нарушений, запись не завершена, некому писать — не пишем", () => {
    assert.deepEqual(ownJournalViolationNotice({ record, violations: [], reportTo: chief, managers: [] }), { skip: "no-violations" });
    assert.deepEqual(ownJournalViolationNotice({ record: { ...record, status: "draft" }, violations, reportTo: chief, managers: [] }), { skip: "not-completed" });
    assert.deepEqual(ownJournalViolationNotice({ record: { ...record, completedById: "u-chief" }, violations, reportTo: chief, managers: [chief] }), { skip: "no-recipients" });
    // Запись исправил руководитель: о своём исправлении ему не пишем, остальным — да.
    assert.deepEqual(ownJournalViolationNotice({ record, violations, reportTo: null, managers: [chief], skipUserId: "u-chief" }), { skip: "no-recipients" });
    const others = ownJournalViolationNotice({ record, violations, reportTo: chief, managers: [chief, owner], skipUserId: "u-chief" });
    assert.ok("send" in others);
    assert.deepEqual(others.send.map((item) => item.userId), ["u-owner"]);
  });
});
