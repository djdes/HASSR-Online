import { latestAndroidRelease } from "@/lib/android-release.server";

export const dynamic = "force-dynamic";

// Available before sign-in, including a linked tablet without a user session.
export async function GET() {
  const release = await latestAndroidRelease();
  return Response.json({ release }, { headers: { "Cache-Control": "no-store" } });
}
