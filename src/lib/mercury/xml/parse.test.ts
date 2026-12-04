import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseVetDocument } from "@/lib/mercury/xml/parse";

/** One vet document as in a GetVetDocumentByUuid response; `referenced` — its referencedDocument nodes. */
function vetDocumentXml(referenced: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/">
  <S:Body>
    <vd:vetDocument xmlns:vd="http://api.vetrf.ru/schema/cdm/mercury/vet-document/v2" xmlns:bs="http://api.vetrf.ru/schema/cdm/base">
      <bs:uuid>7c1a6f52-1b0e-4c39-9a51-2f3b8f0e6d11</bs:uuid>
      <vd:vetDType>TRANSPORT</vd:vetDType>
      ${referenced}
    </vd:vetDocument>
  </S:Body>
</S:Envelope>`;
}

describe("parseVetDocument: сопроводительные документы", () => {
  it("номер документа Ветис — issueNumber; код 1 — ТТН", () => {
    const vsd = parseVetDocument(
      vetDocumentXml(`
        <vd:referencedDocument>
          <vd:issueNumber>260908-1</vd:issueNumber>
          <vd:issueDate>2026-09-08</vd:issueDate>
          <vd:type>1</vd:type>
          <vd:relationshipType>1</vd:relationshipType>
        </vd:referencedDocument>
        <vd:referencedDocument>
          <vd:issueNumber>77</vd:issueNumber>
          <vd:issueDate>2026-09-08</vd:issueDate>
          <vd:type>6</vd:type>
        </vd:referencedDocument>`),
    );
    assert.equal(vsd?.accompanyingDocs, "ТТН 260908-1 2026-09-08; 6 77 2026-09-08");
  });

  it("документ с number (мок, прежний вид) читается как раньше", () => {
    const vsd = parseVetDocument(
      vetDocumentXml(`
        <vd:referencedDocument>
          <vd:type>ТТН</vd:type>
          <vd:number>ТТН №261204-1</vd:number>
        </vd:referencedDocument>`),
    );
    assert.equal(vsd?.accompanyingDocs, "ТТН ТТН №261204-1");
  });
});
