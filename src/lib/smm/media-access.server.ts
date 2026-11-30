import { createHmac, timingSafeEqual } from "node:crypto";
function signature(path: string, expires: number): string {
  const secret = process.env.INTEGRATION_KEY_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("Не настроен ключ доступа к медиа");
  return createHmac("sha256",secret).update(`${path}:${expires}`).digest("hex");
}
export function mediaPublicUrl(path: string): string {
  const expires = Math.floor(Date.now()/1000)+3600;
  return `https://wesetup.ru/api/smm-media?path=${encodeURIComponent(path)}&expires=${expires}&signature=${signature(path,expires)}`;
}
export function validMediaAccess(path: string, expires: number, sig: string): boolean {
  if (!/^(max-channel|smm-media)\/[A-Za-z0-9_-]+\.(jpg|png|gif|webp|mp4)$/.test(path) || !Number.isInteger(expires) || expires < Date.now()/1000 || expires > Date.now()/1000+3601 || !/^[a-f0-9]{64}$/.test(sig)) return false;
  return timingSafeEqual(Buffer.from(sig,"hex"),Buffer.from(signature(path,expires),"hex"));
}

/** Use the existing content-section permission even on legacy /uploads URLs. */
export async function requireSmmMediaAccess(){
  const {getServerSession}=await import("@/lib/server-session");
  const {authOptions}=await import("@/lib/auth");
  const {notFound}=await import("next/navigation");
  const session=await getServerSession(authOptions);
  if(!session)return notFound();
  if(session.user.isRoot)return session;
  const {platformViewerForSession}=await import("@/lib/platform-access.server");
  const {canAccessPlatformPath}=await import("@/lib/platform-access");
  if(!canAccessPlatformPath(await platformViewerForSession(session),"/root/max-channel","GET"))notFound();
  return session;
}
