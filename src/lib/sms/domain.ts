export type SmsChannel = 'sms_neutral' | 'sms_brand' | 'whatsapp';
export type SmsContact = { phone: string; name: string };
export type SmsDraft = { channel: SmsChannel; message: string; sender: string; source: 'users' | 'manual'; phones: string; scheduledAt?: string };
export type SmsRecipient = SmsContact & { status: 'pending' | 'sending' | 'accepted' | 'delivered' | 'failed' | 'uncertain' | 'cancelled'; providerId?: string; error?: string; attemptedAt?: number };
export type SmsRun = { id: string; requestId: string; createdAt: number; scheduledAt: number; draft: SmsDraft; kind: 'test' | 'campaign'; recipients: SmsRecipient[] };
export type SmsAccount = {ready:boolean;error?:string;balance:number|null;prices:Record<SmsChannel,number>;senders:string[]};
export type SmsPreview = {count:number;units:number;encoding:string;segments:number;estimatedBudget:number;account:SmsAccount};
export type SmsState = {account:SmsAccount;clientId:string;keySaved:boolean;userPhones:number;suppressed:string[];history:{id:string;createdAt:number;scheduledAt:number;kind:string;channel:SmsChannel;message:string;total:number;error?:string;counts:Record<string,number>}[]};
export const SMS_CHANNELS: Record<SmsChannel,string> = { sms_neutral: 'SMS · нейтральное имя', sms_brand: 'SMS · брендовое имя', whatsapp: 'WhatsApp' };

export function mobilePhone(value: unknown): string | null {
  let phone=String(value??'').replace(/[^0-9]/g,'');
  if(phone.length===10) phone='7'+phone;
  if(phone.length===11&&phone[0]==='8') phone='7'+phone.slice(1);
  return /^79\d{9}$/.test(phone)?phone:null;
}
export function uniquePhones(rows: {phone:unknown;name?:unknown}[], suppressed: Set<string> = new Set()): SmsContact[] {
  const seen=new Set<string>(); const result:SmsContact[]=[];
  for(const row of rows){const phone=mobilePhone(row.phone);if(!phone||seen.has(phone)||suppressed.has(phone))continue;seen.add(phone);result.push({phone,name:String(row.name??'').slice(0,190)});}
  return result;
}
export function smsMetrics(message:string,channel:SmsChannel) {
  const gsm="@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
  const ext='^{}\\[~]|€'; const unicode=[...message].some(c=>!gsm.includes(c)&&!ext.includes(c));
  const units=unicode?message.length:[...message].reduce((n,c)=>n+(ext.includes(c)?2:1),0);
  const single=unicode?70:160, part=unicode?67:153;
  return {units,encoding:unicode?'UCS-2':'GSM-7',segments:channel==='whatsapp'?1:Math.max(1,units<=single?1:Math.ceil(units/part))};
}
export function parseSmsDraft(raw:unknown):SmsDraft {
  if(!raw||typeof raw!=='object')throw new Error('Проверьте параметры рассылки.');
  const r=raw as Record<string,unknown>;
  if(!Object.prototype.hasOwnProperty.call(SMS_CHANNELS,String(r.channel)))throw new Error('Выберите канал.');
  const channel=r.channel as SmsChannel;
  const message=typeof r.message==='string'?r.message.trim():'';
  if(!message||message.length>(channel==='whatsapp'?1000:2000))throw new Error('Проверьте длину сообщения: до 1000 символов WhatsApp или 2000 SMS.');
  const sender=typeof r.sender==='string'?r.sender.trim():'';
  if(channel==='sms_brand'&&!/^[a-zA-Z0-9_-]{1,11}$/.test(sender))throw new Error('Укажите согласованное брендовое имя (до 11 символов).');
  if(r.source!=='users'&&r.source!=='manual')throw new Error('Выберите базу получателей.');
  const phones=typeof r.phones==='string'?r.phones:'';
  if(phones.length>200000)throw new Error('Список номеров слишком большой.');
  const scheduledAt=typeof r.scheduledAt==='string'&&r.scheduledAt?r.scheduledAt:undefined;
  if(scheduledAt&&(!Number.isFinite(Date.parse(scheduledAt))||Date.parse(scheduledAt)<Date.now()-60000))throw new Error('Выберите будущее время.');
  return {channel,message,sender,source:r.source,phones,scheduledAt};
}
