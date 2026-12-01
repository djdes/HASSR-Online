"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { SMS_CHANNELS, type SmsDraft, type SmsPreview, type SmsState } from '@/lib/sms/domain';
import { smsApi } from './api';


const api=smsApi;
const labels:Record<string,string>={pending:'В очереди',sending:'Отправляется',accepted:'Принято RAMM',delivered:'Доставлено',failed:'Ошибка',uncertain:'Требует проверки у провайдера',cancelled:'Отменено'};
export default function SmsPanel(){
  const [state,setState]=useState<SmsState>();const [preview,setPreview]=useState<SmsPreview>();
  const [draft,setDraft]=useState<SmsDraft>({channel:'sms_neutral',message:'',sender:'',source:'users',phones:''});
  const [schedule,setSchedule]=useState('');const [testPhone,setTestPhone]=useState('');
  const [clientId,setClientId]=useState('');const [key,setKey]=useState('');const [blockedPhone,setBlockedPhone]=useState('');
  const [busy,setBusy]=useState(false);const busyRef=useRef(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');
  const [confirm,setConfirm]=useState<{kind:'test'|'campaign';count:number}|null>(null);
  const requestRef=useRef<{fingerprint:string;id:string}|null>(null);
  const dialogRef=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(confirm&&!dialogRef.current?.open)dialogRef.current?.showModal();},[confirm]);
  const reload=useCallback(async()=>{const value=await api.state();setState(value);setClientId(v=>v||value.clientId);},[]);
  useEffect(()=>{void reload().catch(e=>setError(String(e.message)));const timer=setInterval(()=>{void reload().catch(()=>{});},15000);return()=>clearInterval(timer);},[reload]);
  useEffect(()=>{setPreview(undefined);setConfirm(null);if(!draft.message.trim())return;let active=true;const timer=setTimeout(()=>{api.preview(draft).then(v=>{if(active){setPreview(v);setError('');}}).catch(e=>{if(active)setError(e.message);});},400);return()=>{active=false;clearTimeout(timer);};},[draft]);
  const perform=async(fn:()=>Promise<void>)=>{if(busyRef.current)return;busyRef.current=true;setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError(e instanceof Error?e.message:'Операция не выполнена.');}finally{busyRef.current=false;setBusy(false);}};
  const launch=async()=>{if(!confirm)return;const choice=confirm;setConfirm(null);await perform(async()=>{
    const scheduledAt=schedule?new Date(schedule).toISOString():undefined;
    const fingerprint=JSON.stringify({draft,kind:choice.kind,scheduledAt,testPhone});
    if(requestRef.current?.fingerprint!==fingerprint)requestRef.current={fingerprint,id:crypto.randomUUID()};
    await api.launch({requestId:requestRef.current.id,draft:{...draft,scheduledAt:choice.kind==='test'?undefined:scheduledAt},kind:choice.kind,expectedCount:choice.count,testPhone});
    requestRef.current=null;
    setNotice(choice.kind==='test'?'Тест поставлен в очередь на один номер. Статус появится в истории.':'Рассылка поставлена в очередь.');await reload();
  });};
  return <section className="space-y-5" aria-label="СМС и WhatsApp">
    <header><h2 className="text-xl font-semibold">СМС и WhatsApp</h2><p className="mt-1 text-sm text-[#6f7282]">Рассылки клиентам сайта через RAMM. Выберите канал, базу и проверьте сообщение перед запуском.</p></header>
    {error&&<p role="alert" className="rounded-2xl border border-red-300 bg-red-50 p-4 text-red-800">{error}</p>}
    {notice&&<p role="status" className="rounded-2xl border border-green-300 bg-green-50 p-4 text-green-800">{notice}</p>}
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-4 rounded-3xl border border-[#ececf4] bg-white p-5">
        <label className="block">Канал<select className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" value={draft.channel} disabled={busy} onChange={e=>setDraft({...draft,channel:e.target.value as SmsDraft['channel']})}>{Object.entries(SMS_CHANNELS).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
        {draft.channel==='sms_brand'&&<label className="block">Брендовое имя<input className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" value={draft.sender} maxLength={11} onChange={e=>setDraft({...draft,sender:e.target.value})}/><span className="text-xs text-[#6f7282]">Доступны: {state?.account.senders.join(', ')||'согласуйте имя в RAMM'}</span></label>}
        <label className="block">База получателей<select className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" value={draft.source} disabled={busy} onChange={e=>setDraft({...draft,source:e.target.value as SmsDraft['source']})}><option value="users">Пользователи сайта ({state?.userPhones??'…'} номеров)</option><option value="manual">Ввести номера вручную</option></select></label>
        <p className="text-xs text-[#6f7282]">Учитываются уникальные мобильные РФ из профилей клиентов. Отписки и заблокированные номера исключены. База проверяется повторно перед отправкой.</p>
        {draft.source==='manual'&&<label className="block">Мобильные номера<textarea className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" rows={4} value={draft.phones} onChange={e=>setDraft({...draft,phones:e.target.value})} placeholder="Один номер на строку"/></label>}
        <label className="block">Текст сообщения<textarea className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" rows={7} maxLength={draft.channel==='whatsapp'?1000:2000} value={draft.message} onChange={e=>setDraft({...draft,message:e.target.value})}/></label>
        <label className="block">Запланировать (ваше местное время)<input className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" type="datetime-local" value={schedule} onChange={e=>setSchedule(e.target.value)}/></label>
        <p className="text-xs text-[#6f7282]">Пустое время — начать с ближайшего прохода очереди. До 50 сообщений в минуту.</p>
        <div className="rounded-2xl border border-[#ececf4] bg-white p-4"><h3 className="font-semibold">Тест на один номер</h3><input className="mt-2 w-full rounded-2xl border border-[#ececf4] bg-white p-3" aria-label="Телефон для теста" type="tel" value={testPhone} onChange={e=>setTestPhone(e.target.value)} placeholder="+7…"/><button className="mt-2 rounded-2xl border border-[#ececf4] px-4 py-2 disabled:opacity-50" type="button" disabled={busy||!preview||!testPhone.trim()||!state?.account.ready} onClick={()=>setConfirm({kind:'test',count:1})}>Отправить тест</button></div>
        <button className="rounded-2xl bg-[#5566f6] px-5 py-3 font-medium text-white disabled:opacity-50" type="button" disabled={busy||!preview?.count||!state?.account.ready} onClick={()=>setConfirm({kind:'campaign',count:preview?.count||0})}>Отправить / запланировать ({preview?.count??0})</button>
      </div>
      <div className="space-y-5">
        <div className="rounded-3xl border border-[#ececf4] bg-white p-5"><h3 className="font-semibold">Предпросмотр и бюджет</h3><p className="mt-3 whitespace-pre-wrap break-words rounded-2xl border border-[#ececf4] p-4">{draft.message||'Введите текст сообщения'}</p>{preview&&<p className="mt-3 text-sm">Получателей: {preview.count} · {preview.units} символов · {preview.segments} сегм. · {preview.encoding}<br/>Оценка бюджета: {preview.estimatedBudget.toLocaleString('ru-RU')} ₽</p>}<p className="mt-2 text-xs text-[#6f7282]">Окончательная стоимость определяется RAMM. «Принято RAMM» означает постановку в очередь провайдера.</p></div>
        <details className="rounded-3xl border border-[#ececf4] bg-white p-5" open={!state?.account.ready}><summary className="cursor-pointer font-semibold">Настройки RAMM</summary><p className="mt-3 text-sm">{state?.account.ready?`Подключён · баланс: ${state.account.balance??'не получен'} ₽`:state?.account.error||'Проверка подключения…'}</p><label className="mt-3 block">ID аккаунта<input className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" value={clientId} onChange={e=>setClientId(e.target.value)}/></label><label className="mt-3 block">API ключ<input className="mt-1 w-full rounded-2xl border border-[#ececf4] bg-white p-3" type="password" autoComplete="new-password" value={key} placeholder={state?.keySaved?'Ключ сохранён — оставьте пустым':'Введите ключ RAMM'} onChange={e=>setKey(e.target.value)}/></label><button className="mt-3 rounded-2xl border border-[#ececf4] px-4 py-2" disabled={busy} onClick={()=>void perform(async()=>{await api.settings({clientId,apiKey:key});setKey('');await reload();setNotice('Настройки сохранены.');})}>Сохранить и проверить</button></details>
        <details className="rounded-3xl border border-[#ececf4] bg-white p-5"><summary className="cursor-pointer font-semibold">Стоп-лист ({state?.suppressed.length??0})</summary><input className="mt-3 w-full rounded-2xl border border-[#ececf4] bg-white p-3" aria-label="Заблокировать номер" type="tel" value={blockedPhone} onChange={e=>setBlockedPhone(e.target.value)}/><button className="mt-3 rounded-2xl border border-[#ececf4] px-4 py-2" disabled={busy||!blockedPhone} onClick={()=>void perform(async()=>{await api.suppress({phone:blockedPhone});setBlockedPhone('');await reload();})}>Исключить из рассылок</button></details>
      </div>
    </div>
    {confirm&&<dialog ref={dialogRef} onCancel={()=>setConfirm(null)} aria-labelledby="sms-confirm-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><div className="w-full max-w-md rounded-3xl border border-[#ececf4] bg-white p-6"><h3 id="sms-confirm-title" className="text-lg font-semibold">Подтвердите {confirm.kind==='test'?'тест':'рассылку'}</h3><p className="mt-3">{confirm.kind==='test'?`Только на ${testPhone}`:`Получателей: ${confirm.count}`}. {SMS_CHANNELS[draft.channel]}.</p><div className="mt-5 flex gap-3"><button className="rounded-2xl border border-[#ececf4] px-4 py-2" autoFocus onClick={()=>setConfirm(null)}>Отмена</button><button className="rounded-2xl bg-[#5566f6] px-4 py-2 text-white" disabled={busy} onClick={()=>void launch()}>Подтвердить отправку</button></div></div></dialog>}
    <div className="rounded-3xl border border-[#ececf4] bg-white p-5"><h3 className="font-semibold">История отправок</h3>{!state?.history.length&&<p className="mt-3 text-sm text-[#6f7282]">Отправок пока нет.</p>}<div className="mt-3 space-y-3">{state?.history.map(run=><article key={run.id} className="rounded-2xl border border-[#ececf4] p-4"><p className="font-medium">{SMS_CHANNELS[run.channel]} · {run.kind==='test'?'Тест':'Рассылка'} · {run.total} номеров</p><p className="mt-1 text-xs text-[#6f7282]">{new Date(run.scheduledAt).toLocaleString('ru-RU')}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{run.message}</p><p className="mt-2 text-sm">{Object.entries(run.counts).map(([k,v])=>`${labels[k]||k}: ${v}`).join(' · ')}</p>{run.error&&<p className="mt-2 text-sm text-red-700">{run.error}</p>}{!!run.counts.pending&&<button className="mt-2 rounded-2xl border border-[#ececf4] px-3 py-2 text-sm" disabled={busy} onClick={()=>void perform(async()=>{await api.cancel({id:run.id});await reload();})}>Отменить оставшиеся</button>}</article>)}</div></div>
  </section>;
}
