import assert from "node:assert/strict";
import test from "node:test";

import { collectConfigPersonIds, withoutReadOnlyPeople, dropPeopleFromConfig } from "./carried-config-people";

const cleaning = {
  rooms: [{ id: "r1", name: "Кухня", responsibleUserId: "obs" }],
  cleaningResponsibles: [
    { id: "c1", kind: "cleaning", title: "Уборщица", userId: "obs", userName: "Анна", name: "Анна", code: "C1" },
    { id: "c2", kind: "cleaning", title: "Уборщица", userId: "cleaner", userName: "Ольга", name: "Ольга", code: "C2" },
  ],
  controlResponsibles: [{ id: "k1", kind: "control", title: "Шеф", userId: "ctl", userName: "Мария" }],
  selectedCleanerUserIds: ["obs", "cleaner"],
};

test("collectConfigPersonIds: все люди конфига, в том числе списки", () => {
  assert.deepEqual(collectConfigPersonIds(cleaning).sort(), ["cleaner", "ctl", "obs"]);
  assert.deepEqual(
    collectConfigPersonIds({ approveEmployeeId: "boss", approveEmployee: "Иванов", rows: [{ roomId: "r1" }] }),
    ["boss"]
  );
});

test("dropPeopleFromConfig: строка и должность остаются, человек пустеет", () => {
  const next = dropPeopleFromConfig(cleaning, new Set(["obs", "ctl"]));
  assert.deepEqual(next.cleaningResponsibles[0], {
    id: "c1",
    kind: "cleaning",
    title: "Уборщица",
    userId: "",
    userName: "",
    name: "",
    code: "C1",
  });
  // Пишущий уборщик остаётся как был.
  assert.deepEqual(next.cleaningResponsibles[1], cleaning.cleaningResponsibles[1]);
  assert.equal(next.controlResponsibles[0].userId, "");
  assert.equal(next.controlResponsibles[0].userName, "");
  assert.equal(next.controlResponsibles[0].title, "Шеф");
  assert.deepEqual(next.selectedCleanerUserIds, ["cleaner"]);
  // Название помещения — не имя человека: не трогаем.
  assert.deepEqual(next.rooms[0], { id: "r1", name: "Кухня", responsibleUserId: "" });
  // Исходный конфиг не меняется.
  assert.equal(cleaning.cleaningResponsibles[0].userId, "obs");
});

test("dropPeopleFromConfig: «Утверждаю» плана и графика — id и имя", () => {
  const next = dropPeopleFromConfig(
    {
      approveRole: "Управляющий",
      approveEmployeeId: "obs",
      approveEmployee: "Анна",
      responsibleRole: "Техник",
      responsibleEmployeeId: "tech",
      responsibleEmployee: "Пётр",
    },
    new Set(["obs"])
  );
  assert.deepEqual(next, {
    approveRole: "Управляющий",
    approveEmployeeId: "",
    approveEmployee: "",
    responsibleRole: "Техник",
    responsibleEmployeeId: "tech",
    responsibleEmployee: "Пётр",
  });
});

test("dropPeopleFromConfig: пустой набор — тот же объект", () => {
  assert.equal(dropPeopleFromConfig(cleaning, new Set()), cleaning);
});

test("карты уборки «помещение → люди»: смотрящие убраны, пустое помещение — без записи", () => {
  const config = {
    verifierByRoomId: { r1: ["obs"], r2: ["obs", "chef"], r3: "obs" },
    cleanerByRoomId: { r1: ["cleaner"], r2: ["ctl"] },
    scheduleByRoomId: { r1: { days: [1, 2] } },
  };
  assert.deepEqual(collectConfigPersonIds(config).sort(), ["chef", "cleaner", "ctl", "obs"]);
  const next = dropPeopleFromConfig(config, new Set(["obs", "ctl"]));
  assert.deepEqual(next.verifierByRoomId, { r2: ["chef"] });
  assert.deepEqual(next.cleanerByRoomId, { r1: ["cleaner"] });
  // Не люди — без изменений.
  assert.deepEqual(next.scheduleByRoomId, config.scheduleByRoomId);
});

test("withoutReadOnlyPeople: контроль-группа остаётся проверяющей, наблюдатель — нигде", async () => {
  const reader = {
    user: {
      findMany: async () => [
        { id: "obs", isRoot: false, permissionPreset: "observer" },
        { id: "ctl", isRoot: false, permissionPreset: "control_group" },
        { id: "cook", isRoot: false, permissionPreset: null },
      ],
    },
  };
  const config = {
    controlUserId: "ctl",
    controlUserName: "Контроль",
    verifierByRoomId: { r1: ["ctl", "obs"], r2: ["obs"] },
    cleanerByRoomId: { r1: ["ctl", "cook"] },
    responsibleUserId: "ctl",
    responsibleUserName: "Контроль",
    verifierUserId: "obs",
    checkerUserId: "ctl",
    checkerName: "Контроль",
    controlResponsibles: [
      { id: "k1", kind: "control", userId: "ctl", userName: "Контроль" },
      { id: "k2", kind: "control", userId: "obs", userName: "Смотрит" },
    ],
    cleaningResponsibles: [{ id: "c1", kind: "cleaning", userId: "ctl", userName: "Контроль" }],
  };
  const next = await withoutReadOnlyPeople(reader, "org", config);
  assert.deepEqual(
    next.controlResponsibles.map((row) => row.userId),
    ["ctl", ""]
  );
  assert.equal(next.cleaningResponsibles[0].userId, "");
  assert.equal(next.controlUserId, "ctl");
  assert.equal(next.controlUserName, "Контроль");
  assert.deepEqual(next.verifierByRoomId, { r1: ["ctl"] });
  assert.deepEqual(next.cleanerByRoomId, { r1: ["cook"] });
  assert.equal(next.responsibleUserId, "");
  assert.equal(next.responsibleUserName, "");
  assert.equal(next.verifierUserId, "");
  assert.equal(next.checkerUserId, "ctl");
  assert.equal(next.checkerName, "Контроль");
});
