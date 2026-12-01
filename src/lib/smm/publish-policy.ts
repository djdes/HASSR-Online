import { createHash } from "node:crypto";
export class TargetValidationError extends Error {}

export type PolicyPost = {
  text: string; images: string[]; buttonText?: string | null; buttonUrl?: string | null;
  campaign?: string | null; rubric?: string | null; media?: unknown; poll?: unknown;
  silent?: boolean; pin?: boolean; protect?: boolean; disablePreview?: boolean;
};
function canonical(value:unknown):unknown {
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,item])=>[key,canonical(item)]));
  return value;
}

/** Approval and override authorize this content, never a later revision. */
export function contentFingerprint(post: PolicyPost): string {
  return createHash("sha256").update(JSON.stringify(canonical([
    post.text, post.images, post.buttonText ?? null, post.buttonUrl ?? null,
    post.campaign ?? null, post.rubric ?? null, post.media ?? [], post.poll && typeof post.poll === "object" && "question" in post.poll ? post.poll : null,
    !!post.silent, !!post.pin, !!post.protect, !!post.disablePreview,
  ]))).digest("hex");
}

export function assertPublishPolicy(post: PolicyPost & {
  approval: string; approvalHash?: string | null; overrideHash?: string | null; forcedById?: string | null;
}, verdict: string | null): void {
  const hash = contentFingerprint(post);
  if (post.approval === "pending" || (post.approval === "approved" && post.approvalHash !== hash)) {
    throw new Error("Пост требует согласования текущей версии.");
  }
  if (!verdict || (verdict === "block" && (!post.forcedById || post.overrideHash !== hash))) {
    throw new Error("Публикация заблокирована проверкой качества. Проверьте и подтвердите текущую версию.");
  }
}
