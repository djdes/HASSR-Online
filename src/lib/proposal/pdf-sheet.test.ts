import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BRAND_CONTENT_BOTTOM, BRAND_PAGE, PT, createBrandPdf, type TextStyle } from "@/lib/brand-docs/pdf-kit";

import { buildProposalContent } from "./content";
import * as classic from "./pdf";
import {
  MARGIN_BOTTOM,
  MARGIN_TOP,
  PAGE_H,
  PROPOSAL_OVERFLOW_MESSAGE,
  PdfSheet,
  ProposalOverflowError,
  SHEET_MIN_SCALE,
  bottomDisclaimer,
  fitProposalSheet,
  ladderTiles,
  type SheetFrame,
} from "./pdf-sheet";
import { sampleProposalContext } from "./sample";

/**
 * Общий набор рисования листов «Коротко», «Вопросы и ответы», «Письмо»
 * (2026-12-05): сухой проход меряет, рисующий — рисует; не влезло —
 * плотнее; свободное место раздаётся на промежутки; не влезло даже на
 * самой мелкой ступени — та же ошибка 422, что у «Подробно».
 */

const content = buildProposalContent({ sphere: "restaurant" }, sampleProposalContext());
const QR = { box: { x0: 0, y0: 0, x1: 20, y1: 20, what: "qr-window" }, module: 0.6 };
const frame = (bottom: number, limit: number): SheetFrame => ({ bottom, limit, qr: QR });
const close = (a: number, b: number, label: string) => assert.ok(Math.abs(a - b) < 1e-6, `${label}: ${a} ≠ ${b}`);

describe("fitProposalSheet", () => {
  it("не влезло даже на самой мелкой ступени — ProposalOverflowError с текстом для 422", () => {
    assert.throws(
      () => fitProposalSheet({ content, title: "КП", gaps: 2, maxExtra: 10, compose: () => frame(300, 200) }),
      (error: unknown) =>
        error instanceof ProposalOverflowError && error.message === PROPOSAL_OVERFLOW_MESSAGE && error.sphere === "restaurant",
    );
  });

  it("не влезло на ступени 1 — плотнее, пока не влезет, и лист один", () => {
    // Низ потока: 100 + 200·s; предел 250 → влезает при s ≤ 0,75.
    const render = fitProposalSheet({ content, title: "КП", gaps: 2, maxExtra: 10, compose: (sheet) => frame(100 + 200 * sheet.s, 250) });
    assert.ok(render.scale < 1, `scale ${render.scale}`);
    assert.ok(render.scale >= SHEET_MIN_SCALE && render.scale <= 0.75, `scale ${render.scale}`);
    assert.ok(render.scale > 0.73, `ступень подобрана грубо: ${render.scale}`);
    assert.equal(render.pages, 1);
  });

  it("свободное место раздаётся на промежутки, но не больше maxExtra на каждый", () => {
    for (const maxExtra of [10, 20]) {
      const calls: Array<{ draw: boolean; extra: number }> = [];
      fitProposalSheet({
        content,
        title: "КП",
        gaps: 3,
        maxExtra,
        compose: (sheet, extra) => {
          calls.push({ draw: sheet.draw, extra });
          return frame(150 + 3 * extra, 200);
        },
      });
      const drawn = calls.filter((call) => call.draw);
      assert.equal(drawn.length, 1, "рисующий проход — один");
      close(drawn[0].extra, Math.min(maxExtra, 50 / 3), `maxExtra ${maxExtra}`);
    }
  });

  it("шапка, подвал и QR записаны; QR — ссылка из дизайна", () => {
    const render = fitProposalSheet({
      content,
      title: "КП",
      gaps: 1,
      maxExtra: 5,
      compose: (sheet) => {
        const qr = sheet.qr(content.design.contact.qrUrl, 150, 200, 34);
        return { bottom: 100, limit: 180, qr };
      },
    });
    const letterhead = render.bounds.find((box) => box.what === "letterhead");
    const footer = render.bounds.find((box) => box.what === "footer");
    assert.ok(letterhead && footer, "нет шапки или подвала в bounds");
    close(letterhead.y0, MARGIN_TOP, "верх шапки");
    close(footer.y1, PAGE_H - MARGIN_BOTTOM, "низ подвала");
    assert.equal(render.qr.url, content.design.contact.qrUrl);
    assert.ok(render.qr.box.x1 - render.qr.box.x0 >= 15, "QR мельче 15 мм");
    assert.ok(render.qr.module >= 0.5, `модуль ${render.qr.module}`);
    assert.ok(render.bounds.some((box) => box.what === "qr" && box.x1 - box.x0 === 34), "рамка QR не записана");
    assert.equal(render.buffer.subarray(0, 5).toString("latin1"), "%PDF-");
  });

  it("ошибка и поля — те же, что у «Подробно» (один класс для instanceof в API)", () => {
    assert.equal(classic.ProposalOverflowError, ProposalOverflowError);
    assert.equal(classic.PROPOSAL_OVERFLOW_MESSAGE, PROPOSAL_OVERFLOW_MESSAGE);
    assert.equal(classic.MARGIN_TOP, MARGIN_TOP);
    assert.equal(classic.PAGE_H, PAGE_H);
  });
});

describe("PdfSheet", () => {
  const style: TextStyle = { size: 10, weight: "regular" };

  function spied(draw: boolean) {
    const pdf = createBrandPdf({ title: "проба" });
    const original = pdf.doc.text.bind(pdf.doc);
    let calls = 0;
    pdf.doc.text = ((...args: Parameters<typeof original>) => {
      calls += 1;
      return original(...args);
    }) as typeof pdf.doc.text;
    return { sheet: new PdfSheet(pdf, { draw, scale: 1 }), calls: () => calls };
  }

  it("сухой text ничего не рисует, но записывает рамку шириной width()", () => {
    const { sheet, calls } = spied(false);
    sheet.text("Привет, мир", 50, 60, style, "center", "probe");
    assert.equal(calls(), 0);
    const box = sheet.bounds.at(-1);
    assert.ok(box && box.what === "probe");
    close(box.x1 - box.x0, sheet.width("Привет, мир", style), "ширина");
    close((box.x0 + box.x1) / 2, 50, "по центру");
    close(box.y0, 60 - 0.78 * 10 * PT, "верх строки");
    close(box.y1, 60 + 0.24 * 10 * PT, "низ строки");
  });

  it("рисующий text рисует один раз; right — правый край в x", () => {
    const { sheet, calls } = spied(true);
    sheet.text("Цена", 100, 60, style, "right");
    assert.equal(calls(), 1);
    close(sheet.bounds.at(-1)!.x1, 100, "правый край");
  });

  it("para переносит по ширине и возвращает базовую линию последней строки", () => {
    const { sheet } = spied(false);
    const value = "Сотрудник сканирует QR-код телефоном и вносит запись — она встаёт в журнал с именем того, кто заполнял.";
    const rows = sheet.wrap(value, 60, style);
    assert.ok(rows.length > 1);
    const last = sheet.para(value, 20, 50, 60, style, 1.5, "flow-p");
    close(last, 50 + (rows.length - 1) * 10 * PT * 1.5, "последняя строка");
    const boxes = sheet.bounds.filter((box) => box.what === "flow-p");
    assert.equal(boxes.length, rows.length);
    assert.ok(boxes.every((box) => box.x1 <= 80 + 1e-6), "строка шире абзаца");
    close(sheet.bottomOf("flow-"), last + 0.24 * 10 * PT, "низ потока");
  });

  it("para по центру: каждая строка центрирована на x", () => {
    const { sheet } = spied(false);
    const value = "Уважаемая Виктория Викторовна и уважаемые коллеги из всех филиалов и производственных цехов!";
    sheet.para(value, 100, 50, 70, style, 1.4, "flow-greeting", "center");
    const boxes = sheet.bounds.filter((box) => box.what === "flow-greeting");
    assert.ok(boxes.length > 1);
    for (const box of boxes) close((box.x0 + box.x1) / 2, 100, "центр строки");
  });

  it("ступень плотности сжимает отступы и кегли", () => {
    const pdf = createBrandPdf({ title: "проба" });
    const full = new PdfSheet(pdf, { draw: false, scale: 1 });
    const dense = new PdfSheet(pdf, { draw: false, scale: SHEET_MIN_SCALE });
    close(full.gap(10), 10, "отступ на ступени 1");
    close(full.fs(10), 10, "кегль на ступени 1");
    close(dense.gap(10), 10 * SHEET_MIN_SCALE, "отступ на мелкой ступени");
    assert.ok(dense.fs(10) < 10 && dense.fs(10) > 8, `кегль ${dense.fs(10)}`);
  });

  it("below: низ строки, отступ на ступени, верх следующей; ascent и descent — по кеглю", () => {
    const pdf = createBrandPdf({ title: "проба" });
    const sheet = new PdfSheet(pdf, { draw: false, scale: 0.8 });
    const small: TextStyle = { size: 10 };
    const big: TextStyle = { size: 20 };
    close(sheet.ascent(big), 0.78 * 20 * PT, "ascent");
    close(sheet.descent(small), 0.24 * 10 * PT, "descent");
    close(sheet.below(100, small, 5, big), 100 + 0.24 * 10 * PT + 5 * 0.8 + 0.78 * 20 * PT, "below");
  });

  it("measure считает на сухой копии: рамки листа не меняются, ничего не рисуется", () => {
    const { sheet, calls } = spied(true);
    const last = sheet.measure((dry) => {
      assert.equal(dry.draw, false);
      assert.equal(dry.s, sheet.s);
      return dry.para("Сотрудник сканирует QR-код телефоном и вносит запись в журнал.", 10, 50, 40, style, 1.4, "flow-x");
    });
    assert.ok(last > 50, `последняя строка ${last}`);
    assert.equal(sheet.bounds.length, 0);
    assert.equal(calls(), 0);
  });

  it("zone отмечает нижнюю зону на всю ширину набора до низа содержимого", () => {
    const pdf = createBrandPdf({ title: "проба" });
    const sheet = new PdfSheet(pdf, { draw: false, scale: 1 });
    sheet.zone(220);
    const box = sheet.bounds.at(-1)!;
    assert.deepEqual(box, { x0: BRAND_PAGE.side, y0: 220, x1: BRAND_PAGE.side + BRAND_PAGE.contentW, y1: BRAND_CONTENT_BOTTOM, what: "zone" });
  });
});

describe("общие куски листов", () => {
  it("bottomDisclaimer: последняя строка — на низу содержимого, возвращает верх первой", () => {
    const sheet = new PdfSheet(createBrandPdf({ title: "проба" }), { draw: false, scale: 1 });
    const top = bottomDisclaimer(sheet, "Предложение не является публичной офертой. ".repeat(6).trim());
    const rows = sheet.bounds.filter((box) => box.what === "disclaimer");
    assert.ok(rows.length > 1, "длинная строка не перенеслась");
    close(rows.at(-1)!.y1, BRAND_CONTENT_BOTTOM + 0.24 * 7.5 * PT, "низ последней строки");
    close(top, rows[0].y0, "верх первой строки");
    assert.ok(rows.every((box) => box.x1 <= BRAND_PAGE.side + BRAND_PAGE.contentW + 1e-6));
  });

  it("ladderTiles: подписи и цены ужимаются в ширину плитки, плитки — на всю ширину набора", () => {
    const sheet = new PdfSheet(createBrandPdf({ title: "проба" }), { draw: false, scale: 1 });
    const steps = ["1–99", "100–999", "1000–2499", "2500–4999", "5000–9998", "9999 и более"].map((range, index) => ({
      range,
      label: `${range} объектов`,
      price: `${999 - index * 100} 999 ₽`,
      current: index === 1,
    }));
    const bottom = ladderTiles(sheet, { caption: "", steps }, 100);
    const tiles = sheet.bounds.filter((box) => box.what === "flow-tile");
    assert.equal(tiles.length, 6);
    close(tiles[0].x0, BRAND_PAGE.side, "левый край");
    close(tiles[5].x1, BRAND_PAGE.side + BRAND_PAGE.contentW, "правый край");
    close(bottom, tiles[0].y1, "низ");
    for (const what of ["flow-tile-range", "flow-tile-price"]) {
      sheet.bounds
        .filter((box) => box.what === what)
        .forEach((box, index) => assert.ok(box.x0 >= tiles[index].x0 && box.x1 <= tiles[index].x1, `${what} ${index} шире плитки`));
    }
  });
});
