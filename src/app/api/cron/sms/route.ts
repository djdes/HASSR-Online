import { NextResponse } from 'next/server';
import { checkCronSecret } from '@/lib/cron-auth';
import { smsService } from '@/lib/sms/store.server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){const denied=checkCronSecret(request);if(denied)return denied;try{return NextResponse.json({ok:true,...await smsService.tick()});}catch{console.warn('[sms] cron pass failed');return NextResponse.json({error:'SMS queue failed'},{status:500});}}
