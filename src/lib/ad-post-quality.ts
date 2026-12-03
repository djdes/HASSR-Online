import { analyzePost, applyAllFixes, applyFix, parseReview, type FixId, type RecentPost } from "./smm/quality";
import { WESETUP_BRAND } from "./smm/brand-profile";
import type { AdDraft } from "./ad-studio";

export function postQualityInput(draft: AdDraft, image?: string) {
  return { text: draft.postText ?? "", images: image ? [{}] : draft.postImage==="existing" ? [{branded:true}] : [], buttonText: draft.postButtonText || null,
    buttonUrl: draft.postButtonText ? draft.url : null, rubric: "promo", platforms: ["telegram", "max"] as ("telegram"|"max")[] };
}
export function analyzeAdPost(draft: AdDraft, image?: string, recent: RecentPost[] = []) {
  return analyzePost(postQualityInput(draft,image), WESETUP_BRAND, { recent, includeIdentical:true });
}
export function fixAdPost(draft: AdDraft, image?: string, fix?: FixId): AdDraft {
  const post=postQualityInput(draft,image);
  return { ...draft, postText: fix ? applyFix(post,fix,WESETUP_BRAND) : applyAllFixes(post,WESETUP_BRAND) };
}

export function readAdPostReview(raw:string,source:string) {
  try {
    const data=JSON.parse(raw.slice(raw.indexOf("{"),raw.lastIndexOf("}")+1));
    if(typeof data.tone!=="number" || !Number.isFinite(data.tone) || typeof data.offer!=="number" || !Number.isFinite(data.offer))return null;
    const review=parseReview(raw);
    return review && review.text.length<=8000 ? {...review,source} : null;
  }catch{return null;}
}
