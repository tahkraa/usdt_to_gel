import express from 'express';
import {createHmac,randomUUID} from 'node:crypto';
import {providerTx,readState} from './store.js';
import {hash} from './domain.js';
import type {ProviderState,ProviderJob} from './types.js';
export const secret=()=>process.env.WEBHOOK_SECRET||'local-webhook-secret-change-me';
export const demoKey=()=>process.env.DEMO_KEY||'local-demo-key-change-me';
export const providerUrl=()=>`http://127.0.0.1:${process.env.PROVIDER_PORT||4001}`;
export function result(j:ProviderJob){return j.kind==='aml'?j.report:{key:j.key,amount:j.payload.amount,recipient:j.payload.recipient,status:j.status,providerId:j.key};}
export function providerApp(){
  const app=express();app.use(express.json({limit:'32kb'}));app.use((req,res,next)=>req.headers['x-demo-key']===demoKey()?next():res.sendStatus(401));
  app.post('/jobs/:kind',async(req,res)=>{
    const kind=req.params.kind;if(kind!=='aml'&&kind!=='payout'){res.sendStatus(400);return;}
    const b=req.body;const key=b.key;
    if(typeof key!=='string'){res.sendStatus(400);return;}
    const outcome=await providerTx(s=>{
      const h=hash(JSON.stringify(b));let j=s.jobs[key];
      if(j&&j.hash!==h)return {code:409};
      if(!j){
        const count=s.failures[key]||0;
        if(b.scenario==='temporary_failure'&&count<2){s.failures[key]=count+1;return {code:503};}
        const delay=b.scenario==='late'?Number(process.env.AML_TIMEOUT_MS||120000)+1000:Number(process.env.PROVIDER_DELAY_MS||3000);
        j=s.jobs[key]={key,kind,payload:b,hash:h,scenario:b.scenario,createdAt:Date.now(),readyAt:Date.now()+delay,status:'PROCESSING',callbackSent:false,callbackAttempts:0,lost:false};
      }
      if(b.scenario==='lost_response'&&!j.lost){j.lost=true;return {code:504};}
      return {code:202,job:j};
    });res.status(outcome.code).json(outcome.job?{status:outcome.job.status,report:result(outcome.job)}:{error:'Эмулированная ошибка'});
  });
  app.get('/jobs/:key',async(req,res)=>{const s=await readState<ProviderState>('provider');const j=s.jobs[req.params.key];if(!j){res.sendStatus(404);return;}res.json({status:j.status,report:result(j)});});
  app.get('/chain',async(req,res)=>{const s=await readState<ProviderState>('provider');if(s.chainDown){res.sendStatus(503);return;}const cursor=Number(req.query.cursor||0);res.json({events:s.chain.slice(cursor,cursor+100),cursor:Math.min(s.chain.length,cursor+100),hasMore:cursor+100<s.chain.length,asOf:Date.now()});});
  return app;
}
export async function providerTick(){
  const callbacks=await providerTx(s=>{
    const list:ProviderJob[]=[];
    for(const j of Object.values(s.jobs)){
      if(j.status==='PROCESSING'&&j.scenario!=='never'&&Date.now()>=j.readyAt){
        if(j.kind==='aml'){const risk=j.scenario==='reject'?'HIGH':j.scenario==='review'?'MEDIUM':j.scenario==='unknown'?'UNKNOWN':'LOW';j.status='COMPLETED';j.report={key:j.key,address:j.payload.address,network:'TRON',risk,checkedAt:Date.now(),reasons:[`DEMO_${risk}`]};}
        else j.status=j.scenario==='reject'?'FAILED_FINAL':'SUCCEEDED';
      }
      if(j.status!=='PROCESSING'&&!j.callbackSent&&j.scenario!=='no_callback'){j.callbackAttempts++;list.push(structuredClone(j));}
    }return list;
  });
  for(const j of callbacks){
    const body=JSON.stringify({eventId:`${j.key}:final`,kind:j.kind,orderId:j.payload.orderId,report:result(j)});
    try{
      const send=()=>fetch(`http://127.0.0.1:${process.env.PORT||3000}/api/webhooks/${j.kind}`,{method:'POST',headers:{'content-type':'application/json','x-signature':createHmac('sha256',secret()).update(body).digest('hex')},body,signal:AbortSignal.timeout(3000)});
      const r=await send();if(!r.ok)continue;if(j.scenario==='duplicate')await send();await providerTx(s=>{s.jobs[j.key].callbackSent=true;});
    }catch{/* Durable provider record retries on the next tick. */}
  }
}
