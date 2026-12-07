import assert from "node:assert/strict";
import test from "node:test";
import { reopenClosedGglCampaign } from "./gogetlinks-client.server";

const page = (closed: boolean, ids: string[]) =>
  `<script>CampaignsData.closed = ${closed};</script><form id="campaignsForm">${ids.map((id) => `<input type="checkbox" name="comp_id[]" value="${id}">`).join("")}</form>`;

function fakeGgl(state: { open: boolean }) {
  const posts: string[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const href = String(url);
    if (init?.method === "POST") {
      posts.push(String(init.body));
      state.open = !state.open; // the same endpoint toggles, like the real cabinet
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    const closedTab = href.endsWith("/view_closed");
    const ids = closedTab ? (state.open ? ["4101"] : ["4101", "884931"]) : state.open ? ["884931"] : [];
    return new Response(page(closedTab, ids), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  }) as typeof fetch;
  return { fetchImpl, posts };
}

test("a campaign closed for inactivity is reopened only from the closed tab and verified", async () => {
  const closed = fakeGgl({ open: false });
  assert.equal(await reopenClosedGglCampaign(884931, closed.fetchImpl), "reopened");
  assert.deepEqual(closed.posts, ["comp_id%5B%5D=884931"]);

  const open = fakeGgl({ open: true });
  assert.equal(await reopenClosedGglCampaign(884931, open.fetchImpl), "open");
  assert.deepEqual(open.posts, [], "an open campaign is never posted: the endpoint would close it");

  assert.equal(await reopenClosedGglCampaign(0, open.fetchImpl), "failed");
});
