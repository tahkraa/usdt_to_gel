import {appTx,claimOutbox,readState,retryOutbox} from './store.js';
import {applyAml,applyPayout,ingest,maintenance} from './domain.js';
import {providerUrl,demoKey} from './provider.js';
import type {State} from './types.js';
async function call(path:string,body?:any){const r=await fetch(providerUrl()+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-demo-key':demoKey()},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(5000)});if(!r.ok)throw new Error(`Provider HTTP ${r.status}`);return r.json() as Promise<any>;}
export async function workerTick(){
  // Chain observation persists each page before advancing its cursor.
  try{let cursor=await appTx(s=>s.chainCursor),more=true,asOf=0;while(more){const r=await call(`/chain?cursor=${cursor}`);await appTx(s=>{for(const t of r.events)ingest(s,t);s.chainCursor=r.cursor;});cursor=r.cursor;more=r.hasMore;asOf=r.asOf;}await appTx(s=>{s.chainHealthy=true;s.lastChainSync=asOf;maintenance(s);});}
  catch{await appTx(s=>{s.chainHealthy=false;maintenance(s);});}
  const claimed=await claimOutbox(10,15000);
  for(const task of claimed){
    const state=await readState<State>('app'),o=state.orders[task.order_id];
    if(!o){await retryOutbox(task.id,task.attempts,'Заявка не найдена в durable state',60000);continue;}
    const finished=task.kind==='aml'?o.aml.decision!=='PENDING':!o.payout||['SUCCEEDED','FAILED_FINAL'].includes(o.payout.state);
    if(finished||task.kind==='payout'&&o.reviewReason&&o.payout?.state==='QUEUED'){await appTx(s=>{delete s.tasks[task.id];});continue;}
    try{
      const key=task.kind==='aml'?o.aml.key:o.payout!.key;
      let r:any;
      try{r=await call(`/jobs/${key}`);}catch(e){if(!(e instanceof Error)||!e.message.endsWith('404'))throw e;
        const payload=task.kind==='aml'?{key,orderId:o.id,address:o.sender,network:'TRON',scenario:o.amlScenario}:{key,orderId:o.id,amount:o.quote.gelMinor,recipient:o.recipient,scenario:o.payScenario};
        r=await call(`/jobs/${task.kind}`,payload);
      }
      await appTx(s=>{const current=s.orders[o.id];if(task.kind==='aml'){if(r.status==='COMPLETED')applyAml(s,o.id,r.report);else if(current.aml.decision==='PENDING')current.aml.state='PENDING';}else applyPayout(s,o.id,r.report);});
      // Keep PROCESSING jobs in outbox. Provider lookup by the same key makes retries idempotent.
      await retryOutbox(task.id,task.attempts,'Ожидание результата провайдера',1000);
    }catch(e){const msg=e instanceof Error?e.message:'Ошибка провайдера';await retryOutbox(task.id,task.attempts,msg,Math.min(30000,500*2**Math.min(task.attempts,6)));if(task.kind==='payout')await appTx(s=>{const current=s.orders[o.id];if(current.payout&&!['SUCCEEDED','FAILED_FINAL'].includes(current.payout.state))current.payout.state='UNKNOWN';});}
  }
}
