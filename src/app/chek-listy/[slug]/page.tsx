import { SemanticLandingPage, semanticLandingByPath, semanticLandingMetadata } from "@/components/public/semantic-landing-page";

/** Страница семантического ядра (спека semantic-core-2026-12): текст — src/content/semantic-core/pages. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return semanticLandingMetadata(semanticLandingByPath(`/chek-listy/${slug}`));
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <SemanticLandingPage landing={semanticLandingByPath(`/chek-listy/${slug}`)} />;
}
