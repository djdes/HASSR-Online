import assert from "node:assert/strict";
import test from "node:test";
import { campaignCommandSchema, listLiveCampaigns, manageLiveCampaign, type CampaignCommand, type LiveCampaign } from "./direct-campaign-management";
import type { DirectCall } from "./ad-studio";
import { platformGateFor } from "./platform-access";

const row: LiveCampaign = { Id: 42, Name: "Campaign", State: "SUSPENDED", Status: "ACCEPTED", Type: "UNIFIED_CAMPAIGN" };
const command: CampaignCommand = { id: 42, action: "resume", confirm: true, expectedState: "SUSPENDED", expectedName: "Campaign" };
function provider(campaign = row, response: Record<string, unknown> = { ResumeResults: [{ Id: 42 }] }) {
  const calls: Array<{ service: string; method: string; params: object }> = [];
  const call: DirectCall = async (service, method, params) => { calls.push({ service, method, params }); return method === "get" ? { Campaigns: [campaign] } : response; };
  return { call, calls };
}
test("reads paginated live campaigns, including unified campaigns and clarification", async () => {
  const result = await listLiveCampaigns(async (service, method, params) => {
    assert.equal(service, "campaigns"); assert.equal(method, "get");
    assert.deepEqual((params as { Page: object }).Page, { Limit: 100, Offset: 100 });
    return { Campaigns: [{ ...row, StatusClarification: "Review" }], LimitedBy: 200 };
  }, 100);
  assert.equal(result.nextOffset, 200); assert.equal(result.campaigns[0].StatusClarification, "Review");
  assert.deepEqual(await listLiveCampaigns(async () => ({ Campaigns: [] })), { campaigns: [], nextOffset: null });
  await assert.rejects(listLiveCampaigns(async () => ({ Campaigns: [row], LimitedBy: 100 }), 100));
});
test("resume requires explicit confirmation and matching fresh state", async () => {
  const p = provider(); await assert.rejects(manageLiveCampaign(p.call, { ...command, confirm: false }), /confirmation_required/);
  assert.equal(p.calls.length, 0);
  await manageLiveCampaign(p.call, command);
  assert.deepEqual(p.calls.map(c => c.method), ["get", "resume"]);
  assert.deepEqual(p.calls[1].params, { SelectionCriteria: { Ids: [42] } });
  for (const changed of [{ State: "ON" }, { Name: "Edited elsewhere" }]) {
    const stale = provider({ ...row, ...changed });
    await assert.rejects(manageLiveCampaign(stale.call, command), /stale/); assert.equal(stale.calls.length, 1);
  }
});
test("rename and suspend use exact campaign IDs and validate item failures", async () => {
  const rename = provider(row, { UpdateResults: [{ Id: 42 }] });
  await manageLiveCampaign(rename.call, { ...command, action: "rename", name: " New " });
  assert.deepEqual(rename.calls[1].params, { Campaigns: [{ Id: 42, Name: "New" }] });
  const suspend = provider({ ...row, State: "ON" }, { SuspendResults: [{ Id: 42 }] });
  await manageLiveCampaign(suspend.call, { ...command, expectedState: "ON", action: "suspend" });
  assert.equal(suspend.calls[1].method, "suspend");
  for (const response of [{ ResumeResults: [{ Id: 42, Errors: [{}] }] }, { ResumeResults: [] }, { ResumeResults: [{ Id: 99 }] }]) {
    const rejected = provider(row, response); await assert.rejects(manageLiveCampaign(rejected.call, command), /direct_rejected/);
    assert.equal(rejected.calls.length, 2, "no mutation retries");
  }
});
test("rejects unsafe IDs, unsupported state/type, missing name and absent campaigns", async () => {
  for (const id of [-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.equal(campaignCommandSchema.safeParse({ ...command, id }).success, false);
  for (const changed of [{ State: "ARCHIVED" }, { Type: "MOBILE_APP_CAMPAIGN" }]) {
    const p = provider({ ...row, ...changed });
    await assert.rejects(manageLiveCampaign(p.call, { ...command, expectedState: changed.State ?? row.State }), /unsupported/);
    assert.equal(p.calls.length, 1);
  }
  await assert.rejects(manageLiveCampaign(async () => ({ Campaigns: [] }), command), /not_found/);
  await assert.rejects(manageLiveCampaign(provider().call, { ...command, action: "rename" }), /invalid/);
});
test("live management mutations require superadmin; reads retain SEO access", () => {
  assert.equal(platformGateFor("/api/root/yandex-direct/campaigns", "GET"), "seo");
  assert.equal(platformGateFor("/api/root/yandex-direct/campaigns", "POST"), "superadmin");
});
