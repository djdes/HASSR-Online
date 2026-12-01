import { NextResponse } from 'next/server';
import { requireSuperRoot } from '@/lib/auth-helpers';
import { smsService } from '@/lib/sms/store.server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(){await requireSuperRoot();return NextResponse.json(await smsService.state());}
export async function POST(request:Request){
  await requireSuperRoot();
  try{
    const body=await request.json();const action=new URL(request.url).searchParams.get('action');
    if(action==='preview')return NextResponse.json(await smsService.preview(body));
    if(action==='launch')return NextResponse.json(await smsService.launch(body));
    if(action==='settings')return NextResponse.json(await smsService.settings(body));
    if(action==='suppress')return NextResponse.json(await smsService.suppress(body));
    if(action==='cancel')return NextResponse.json(await smsService.cancel(String(body?.id||'')));
    return NextResponse.json({error:'Неизвестная операция.'},{status:400});
  }catch(error){console.warn('[sms] request rejected');return NextResponse.json({error:error instanceof Error?error.message:'Операция не выполнена.'},{status:400});}
}
