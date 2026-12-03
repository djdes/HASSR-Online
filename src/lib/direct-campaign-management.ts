import { z } from "zod";
import { directId, type DirectCall } from "./ad-studio";

export const liveCampaignSchema = z.object({
  Id: z.number().int().positive().safe(), Name: z.string(), State: z.string(),
  Status: z.string(), Type: z.string(), StatusClarification: z.string().optional(),
});
export type LiveCampaign = z.infer<typeof liveCampaignSchema>;
export const campaignCommandSchema = z.object({
  id: z.number().int().positive().safe(), action: z.enum(["rename", "suspend", "resume"]),
  expectedState: z.string(), expectedName: z.string(), name: z.string().trim().min(1).max(255).optional(),
  confirm: z.boolean().optional(),
});
export type CampaignCommand = z.infer<typeof campaignCommandSchema>;
const fields = ["Id", "Name", "State", "Status", "Type", "StatusClarification"];

export async function listLiveCampaigns(call: DirectCall, offset = 0) {
  const result = await call("campaigns", "get", { SelectionCriteria: {}, FieldNames: fields, Page: { Limit: 100, Offset: offset } });
  const campaigns = z.array(liveCampaignSchema).parse(result.Campaigns);
  const nextOffset = result.LimitedBy === undefined ? null : z.number().int().positive().parse(result.LimitedBy);
  if (nextOffset !== null && nextOffset <= offset) throw new Error("direct_rejected");
  return { campaigns, nextOffset };
}

export async function manageLiveCampaign(call: DirectCall, input: CampaignCommand) {
  const c = campaignCommandSchema.parse(input);
  if (c.action === "resume" && c.confirm !== true) throw new Error("confirmation_required");
  if (c.action === "rename" && !c.name) throw new Error("invalid");
  const result = await call("campaigns", "get", { SelectionCriteria: { Ids: [c.id] }, FieldNames: fields });
  const rows = z.array(liveCampaignSchema).parse(result.Campaigns);
  const row = rows.find(row => row.Id === c.id);
  if (!row) throw new Error("not_found");
  if (row.State !== c.expectedState || row.Name !== c.expectedName) throw new Error("stale");
  if (!["TEXT_CAMPAIGN", "UNIFIED_CAMPAIGN"].includes(row.Type) || ["ARCHIVED", "CONVERTED", "ENDED"].includes(row.State)) throw new Error("unsupported");
  if (c.action === "resume" && row.State !== "SUSPENDED") throw new Error("stale");
  if (c.action === "suspend" && !["ON", "OFF"].includes(row.State)) throw new Error("stale");
  const response = c.action === "rename"
    ? await call("campaigns", "update", { Campaigns: [{ Id: c.id, Name: c.name }] })
    : await call("campaigns", c.action, { SelectionCriteria: { Ids: [c.id] } });
  const resultKey = c.action === "rename" ? "UpdateResults" : c.action === "resume" ? "ResumeResults" : "SuspendResults";
  if (directId(response, resultKey) !== c.id) throw new Error("direct_rejected");
}
