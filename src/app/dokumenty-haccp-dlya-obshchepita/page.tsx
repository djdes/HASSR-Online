import { SemanticLandingPage, semanticLandingByPath, semanticLandingMetadata } from "@/components/public/semantic-landing-page";

/** Страница семантического ядра (спека semantic-core-2026-12): текст — src/content/semantic-core/pages. */
export const dynamic = "force-dynamic";

const PATH = "/dokumenty-haccp-dlya-obshchepita";

export function generateMetadata() {
  return semanticLandingMetadata(semanticLandingByPath(PATH));
}

export default function Page() {
  return <SemanticLandingPage landing={semanticLandingByPath(PATH)} />;
}
