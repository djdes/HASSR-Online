import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { checkPostLinks } from "@/lib/smm/link-check.server";
export async function POST(request: Request) {
  await requireRoot();
  const input = z.object({text:z.string().max(4000),buttonUrl:z.string().max(1500).nullish()}).safeParse(await request.json());
  if (!input.success) return NextResponse.json({error:"Проверьте текст"},{status:400});
  try {return NextResponse.json({results:await checkPostLinks(input.data.text,input.data.buttonUrl)});}
  catch {return NextResponse.json({error:"Проверяется не более 20 ссылок за запрос"},{status:422});}
}
