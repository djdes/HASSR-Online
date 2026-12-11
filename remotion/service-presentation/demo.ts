import type { PresentationProps } from "@/lib/weekly-video/timeline";

/** Демо-сценарий без голоса: на нём видно каждый тип визуала (для студии и стоп-кадров). */
export const DEMO_PROPS: PresentationProps = {
  musicSrc: null,
  voices: Array(9).fill(null),
  script: {
    title: "Электронные журналы вместо бумаги: демо",
    description: "Демонстрационный сценарий композиции ServicePresentation: по слайду на каждый тип визуала.",
    tags: ["журналы", "общепит", "хассп"],
    slides: [
      {
        kind: "hook",
        heading: "Журналы без бумаги",
        say: "Бумажные журналы теряются, а проверка приходит внезапно. Есть способ проще.",
        visual: {
          type: "icons",
          items: [
            { icon: "journal", label: "журналы" },
            { icon: "thermometer", label: "температура" },
            { icon: "cleaning", label: "уборка" },
            { icon: "staff", label: "сотрудники" },
            { icon: "pdf", label: "отчёты" },
            { icon: "shield", label: "проверки" },
          ],
        },
      },
      {
        kind: "problem",
        heading: "Что не так с бумагой",
        chapter: 1,
        say: "Раньше записи вели от руки и искали подписи. Теперь всё в телефоне, сразу и без потерь.",
        visual: {
          type: "compare",
          items: [
            { icon: "paper", label: "бумажный журнал", state: "bad" },
            { icon: "clock", label: "поиск подписей", state: "bad" },
            { icon: "fine", label: "риск штрафа", state: "bad" },
            { icon: "phone", label: "журнал в телефоне", state: "ok" },
            { icon: "check", label: "записи сразу", state: "ok" },
            { icon: "shield", label: "порядок в учёте", state: "ok" },
          ],
        },
      },
      {
        kind: "feature",
        heading: "Что проверяет система",
        chapter: 2,
        say: "Сервис следит за температурой, сроками и подписями. Ничего не пропадает.",
        visual: {
          type: "checklist",
          items: [
            { icon: "thermometer", label: "температура в норме" },
            { icon: "clock", label: "сроки годности" },
            { icon: "staff", label: "подписи сотрудников" },
            { icon: "alert", label: "пропущенная запись", state: "bad" },
          ],
        },
      },
      {
        kind: "how",
        heading: "Как это работает",
        chapter: 3,
        say: "Сотрудник сканирует код, вносит запись, а система сама собирает отчёт.",
        visual: {
          type: "flow",
          items: [
            { icon: "qr", label: "сканируют QR" },
            { icon: "pen", label: "вносят запись" },
            { icon: "bell", label: "приходит сигнал" },
            { icon: "report", label: "готов отчёт" },
          ],
        },
      },
      {
        kind: "feature",
        heading: "Каждый день по кругу",
        chapter: 4,
        say: "Смена за сменой журналы заполняются, проверяются и уходят в архив.",
        visual: {
          type: "cycle",
          items: [
            { icon: "pen", label: "заполнили" },
            { icon: "inspector", label: "проверили" },
            { icon: "pdf", label: "в архив" },
            { icon: "calendar", label: "новый день" },
          ],
        },
      },
      {
        kind: "feature",
        heading: "Холодильник №1",
        say: "Каждая точка учёта — отдельная карточка с нормой и статусом.",
        stat: "в норме",
        visual: {
          type: "card",
          items: [
            { icon: "fridge", label: "Холодильник №1" },
            { icon: "thermometer", label: "температура +4 °C", state: "ok" },
            { icon: "clock", label: "запись в 08:00", state: "ok" },
            { icon: "pen", label: "подпись повара", state: "bad" },
          ],
        },
      },
      {
        kind: "proof",
        heading: "Так выглядит журнал",
        say: "Вот экран журналов: все записи собраны в одном месте.",
        screen: "journals",
        visual: { type: "screen", items: [] },
      },
      {
        kind: "proof",
        heading: "Пробный период",
        say: "Попробовать можно бесплатно, ничего не покупая заранее.",
        stat: "14 дней",
        body: "бесплатно, без карты",
        visual: { type: "stat", items: [] },
      },
      {
        kind: "cta",
        heading: "Начните сегодня",
        say: "Заходите на сайт, регистрируйтесь и подключайте журналы за один вечер.",
      },
    ],
  },
};
