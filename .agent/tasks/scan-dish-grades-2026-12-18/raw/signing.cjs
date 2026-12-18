const assert = require("node:assert/strict");
const events = [];
const writes = [];
const doc = {
  id: "doc", organizationId: "org", template: {code: "finished_product"}, status: "active",
  config: {
    commissionMembers: [{id:"m1", role:"Член комиссии", employeeId:"u", employeeName:"Test"}],
    rows:[{id:"r1", productName:"Запеканка", productionDateTime:"2026-12-18 12:00",
      rejectionTime:"2026-12-18 12:05", organoleptic:"Отлично", portionWeight:"200",
      signatures:[{userId:"previous",name:"Previous",signedAt:"2026-12-18T10:00:00Z",method:"qr",snapshot:{productName:"Запеканка"}}]}],
  },
};
global.prisma = { $transaction: fn => fn({
  $queryRaw: async () => [],
  journalDocument: {findUnique: async () => doc, update: async ({data}) => writes.push(data.config.rows[0])},
  signatureEvent: {create: async ({data}) => events.push(data.entryRef)},
}) };
const { signBrakerageRows } = require("../../../../src/lib/brakerage-signatures");
const { isSignatureOutdated } = require("../../../../src/lib/brakerage-commission");
const entry = { rowId:"r1", originalProductName:"Запеканка", productName:"Сырники", grade:"Отлично", rejectionTime:"1240" };
const input = { organizationId:"org", documentId:"doc", signer:{id:"u",name:"Test"}, method:"qr", entries:[entry], canRenameDish:true };
(async () => {
  for (const [extra, expected] of [
    [{ canRenameDish:false },403],
    [{ organizationId:"other" },404],
    [{ entries:[{...entry,originalProductName:"stale"}] },409],
    [{ entries:[{...entry,productName:" "}] },400],
    [{ entries:[{...entry,productName:"x".repeat(201)}] },400],
  ]) {
    const result = await signBrakerageRows({...input,...extra});
    assert.equal(result.status,expected,JSON.stringify(result));
  }
  assert.equal(events.length + writes.length, 0);
  for (const method of ["qr","session"]) {
    const result = await signBrakerageRows({...input, method});
    assert.equal(result.ok,true,JSON.stringify(result));
    const row = writes.at(-1);
    assert.equal(row.productName,"Сырники");
    assert.equal(row.rejectionTime,"2026-12-18 12:40");
    assert.equal(row.signatures.find(s => s.userId === "u").snapshot.productName,"Сырники");
    assert.equal(events.at(-1).snapshot.productName,"Сырники");
    assert.ok(isSignatureOutdated(row,row.signatures.find(s => s.userId === "previous")));
  }
  console.log("PASS transactional signing with mocked storage: permissions, tenant, stale/empty/long input, QR and session, time, snapshots");
})().catch(err => { console.error(err); process.exitCode = 1; });
