import {createHash,randomUUID} from 'node:crypto';
import {quote} from './money.js';
import {validTronAddress} from './address.js';
import type {State,Order,Task,Transfer} from './types.js';
export const AML_SCENARIOS=['approve','reject','review','unknown','temporary_failure','no_callback','never','late','duplicate','lost_response'];
export const PAY_SCENARIOS=['success','reject','lost_response','never','duplicate','no_callback'];
export function stable(value:any):string { if(value===null||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(stable).join(',')+']';return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';}
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export const note=(o:Order,message:string,now=Date.now())=>{o.events.push({at:now,message});};
export function freeReserve(s:State){return s.balance-Object.values(s.orders).filter(o=>o.reserve==='HELD').reduce((n,o)=>n+o.quote.gelMinor,0);}
export function task(s:State,o:Order,kind:Task['kind'],now:number){const id=`${kind}:${o.id}`;s.tasks[id]??={id,kind,orderId:o.id,next:now,attempts:0,lease:0};}
export function createOrder(s:State,b:any,idem:string,now=Date.now()):{order:Order;created:boolean}{
  if(!/^[\w-]{16,100}$/.test(idem))throw new Error('Некорректный Idempotency-Key');
  if(typeof b.accessToken!=='string'||! /^[a-f0-9]{64}$/.test(b.accessToken))throw new Error('Требуется случайный токен доступа (64 hex)');
  if(!validTronAddress(b.sender))throw new Error('Некорректный TRON Base58Check адрес');
  if(!/^demo-card-[a-zA-Z0-9-]{1,32}$/.test(b.recipient||''))throw new Error('Используйте тестовый идентификатор demo-card-...');
  if(b.acceptTerms!==true)throw new Error('Подтвердите демонстрационные условия');
  const q=quote(b.amount),aml=b.amlScenario||'approve',pay=b.payScenario||'success';
  if(!AML_SCENARIOS.includes(aml)||!PAY_SCENARIOS.includes(pay))throw new Error('Неизвестный сценарий');
  const tokenHash=hash(b.accessToken);
  const requestHash=hash(JSON.stringify({q,sender:b.sender,recipient:b.recipient,aml,pay,tokenHash}));
  const old=Object.values(s.orders).find(o=>o.idem===idem);
  if(old){if(old.requestHash!==requestHash)throw new Error('CONFLICT: ключ уже использован с другими данными');return {order:old,created:false};}
  const id=randomUUID();
  const o:Order={id,tokenHash,requestHash,idem,createdAt:now,sender:b.sender,recipient:b.recipient,quote:q,status:'AML_PENDING',aml:{key:`aml-${id}`,state:'QUEUED',decision:'PENDING',deadline:now+Number(process.env.AML_TIMEOUT_MS||120000),policy:'demo-v1'},amlScenario:aml,payScenario:pay,received:'0',reserve:'NONE',events:[]};
  s.orders[id]=o;note(o,'Заявка создана. Оплата закрыта.',now);task(s,o,'aml',now);return {order:o,created:true};
}
export function publicOrder(o:Order){const {tokenHash,requestHash,idem,...rest}=o;return rest;}
export function review(o:Order,reason:string,now=Date.now()){
  // A late deposit after completed payout cannot undo settled accounting.
  if(o.reviewReason===reason)return;
  o.reviewReason=reason;if(o.status!=='COMPLETED')o.status='REVIEW_REQUIRED';note(o,reason,now);
}
export function applyAml(s:State,id:string,r:any,now=Date.now()){
  const o=s.orders[id];if(!o)return;
  if(r.key!==o.aml.key||r.address!==o.sender||r.network!=='TRON'||!['LOW','MEDIUM','HIGH','UNKNOWN'].includes(r.risk))throw new Error('Некорректный AML-отчёт');
  if(o.aml.report){if(stable(o.aml.report)!==stable(r))review(o,'Противоречивые AML-отчёты',now);return;}
  o.aml.report=r;
  if(o.aml.decision==='UNAVAILABLE'||now>=o.aml.deadline){o.aml.state='UNAVAILABLE';o.aml.decision='UNAVAILABLE';o.status='AML_UNAVAILABLE';note(o,'Поздний AML-отчёт сохранён без открытия оплаты',now);return;}
  o.aml.state='COMPLETED';
  if(r.risk==='HIGH'){o.aml.decision='REJECTED';o.status='AML_REJECTED';note(o,'AML: отказ',now);return;}
  if(r.risk!=='LOW'){o.aml.decision='REVIEW_REQUIRED';review(o,'AML: требуется рассмотрение',now);return;}
  o.aml.decision='APPROVED';
  const address=s.addresses.find(a=>!a.orderId);
  if(!address){o.status='NO_ADDRESS';note(o,'Пул адресов исчерпан; оплата недоступна',now);return;}
  if(freeReserve(s)<o.quote.gelMinor){o.status='NO_LIQUIDITY';note(o,'Недостаточно резерва GEL; оплата недоступна',now);return;}
  address.orderId=id;o.address=address.address;o.reserve='HELD';o.payFrom=now;o.payUntil=now+Number(process.env.PAYMENT_WINDOW_MS||1800000);o.status='AWAITING_PAYMENT';note(o,'AML одобрена. GEL зарезервированы, выданы тестовые реквизиты',now);
}
export function ingest(s:State,t:Transfer,now=Date.now()){
  const prev=s.transfers[t.key];
  if(prev?.confirmed)return;
  s.transfers[t.key]={...t,seenAt:prev?.seenAt||now};
}
export function reconcile(s:State,o:Order,now=Date.now()){
  if(!o.address)return;
  const ts=Object.values(s.transfers).filter(t=>t.to===o.address);
  let received=0n,pending=false,issue='';
  for(const t of ts){
    if(!t.confirmed){pending=true;continue;}
    if(!t.success){t.reason='FAILED_EXECUTION';continue;}
    if(t.network!=='TRON'||t.contract!=='DEMO_USDT_TRC20'){t.reason='WRONG_ASSET';issue='Обнаружен неподдерживаемый актив';continue;}
    if(t.from!==o.sender){t.reason='WRONG_SENDER';issue='Перевод с другого адреса';continue;}
    if(t.blockTime<(o.payFrom||0)||t.blockTime>(o.payUntil||0)){t.reason='OUTSIDE_WINDOW';issue='Перевод вне срока оплаты';continue;}
    t.reason='ELIGIBLE';received+=BigInt(t.units);
  }
  o.received=received.toString();
  if(issue){review(o,issue,now);return;}
  if(received>BigInt(o.quote.amountUnits)){review(o,'Переплата: требуется разбирательство',now);return;}
  if(o.reviewReason||o.payout||o.status==='COMPLETED')return;
  if(o.reserve==='RELEASED'&&received>0n){review(o,'Поступление обнаружено после освобождения резерва',now);return;}
  if(received===BigInt(o.quote.amountUnits)&&!pending){
    if(o.reserve!=='HELD'||o.aml.decision!=='APPROVED'){review(o,'Нет действующего резерва или разрешения AML',now);return;}
    o.status='PAYOUT_PENDING';o.payout={key:`payout-${o.id}-1`,state:'QUEUED',createdAt:now};task(s,o,'payout',now);note(o,'Оплата подтверждена. Создано единственное поручение на выплату',now);return;
  }
  if(now>=(o.payUntil||Infinity)){
    if(pending){o.status='CONFIRMING';return;}
    if(received>0n){review(o,'Недоплата по завершении срока',now);return;}
    if(s.chainHealthy&&s.lastChainSync>=(o.payUntil||Infinity)&&o.reserve==='HELD'){o.reserve='RELEASED';o.status='EXPIRED';note(o,'Срок истёк, поступлений нет, резерв освобождён',now);}return;
  }
  o.status=pending?'CONFIRMING':received>0n?'PARTIAL_PAYMENT':'AWAITING_PAYMENT';
}
export function applyPayout(s:State,id:string,r:any,now=Date.now()){
  const o=s.orders[id];if(!o?.payout)return;
  if(r.key!==o.payout.key||r.amount!==o.quote.gelMinor||r.recipient!==o.recipient||!['PROCESSING','SUCCEEDED','FAILED_FINAL'].includes(r.status))throw new Error('Некорректный отчёт выплаты');
  const old=o.payout.state;
  if(old==='SUCCEEDED'||old==='FAILED_FINAL'){if(r.status!=='PROCESSING'&&r.status!==old)review(o,'Противоречивый финальный результат выплаты',now);return;}
  o.payout.providerId=r.providerId;
  o.payout.state=r.status;
  if(r.status==='SUCCEEDED'){
    if(o.reserve!=='HELD'){review(o,'Выплата подтверждена без удержанного резерва',now);return;}
    s.balance-=o.quote.gelMinor;s.spent+=o.quote.gelMinor;o.reserve='SPENT';o.status='COMPLETED';note(o,'Эмулятор подтвердил выплату GEL. Обмен завершён',now);
  }else if(r.status==='FAILED_FINAL')review(o,'Провайдер окончательно отклонил выплату; резерв сохранён',now);
}
export function maintenance(s:State,now=Date.now()){
  for(const o of Object.values(s.orders)){
    if(o.aml.decision==='PENDING'&&now>=o.aml.deadline){o.aml.state='UNAVAILABLE';o.aml.decision='UNAVAILABLE';o.status='AML_UNAVAILABLE';note(o,'Истёк общий срок AML. Оплата закрыта',now);}
    reconcile(s,o,now);
    if(o.payout&&!['SUCCEEDED','FAILED_FINAL'].includes(o.payout.state)&&now-o.payout.createdAt>Number(process.env.PAYOUT_REVIEW_MS||120000))review(o,'Длительная неопределённость выплаты; новые попытки запрещены',now);
  }
}
