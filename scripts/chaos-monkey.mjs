import {randomUUID} from 'node:crypto';
import os from 'node:os';

const base=(process.env.BASE_URL||'http://127.0.0.1:3000').replace(/\/$/,'');
const key=process.env.DEMO_KEY||'local-demo-key-change-me';
const actor=process.env.CLIENT_ID||os.hostname();
const count=Number(process.env.DUPLICATE_REQUESTS||8);
const sender='TJRabPrwbZy45sbavfcjinPJC18kjpRTv';

async function request(path,{method='GET',body,headers={}}={}){
  const r=await fetch(base+'/api'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(`${method} ${path}: HTTP ${r.status} ${data.error||''}`);
  return data;
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const failures=[];
try{
  await request('/config');
  const scenarios=['reject','review','never'];
  const runs=await Promise.all(scenarios.map(async(scenario,i)=>{
    const accessToken=randomUUID().replaceAll('-','').repeat(2);
    const idem=randomUUID();
    const body={amount:'50',sender,recipient:`demo-card-${actor.replace(/[^a-zA-Z0-9-]/g,'').slice(0,12)||'client'}-${i}`,acceptTerms:true,accessToken,amlScenario:scenario,payScenario:'success'};
    const headers={'Idempotency-Key':idem,'x-demo-key':key};
    const copies=await Promise.all(Array.from({length:count},()=>request('/orders',{method:'POST',body,headers})));
    const ids=new Set(copies.map(x=>x.id));
    if(ids.size!==1)throw new Error(`${scenario}: duplicate requests created ${ids.size} distinct orders`);
    const order=await request(`/orders/${copies[0].id}`,{headers:{Authorization:`Bearer ${accessToken}`}});
    const target=scenario==='reject'?'AML_REJECTED':scenario==='review'?'REVIEW_REQUIRED':'AML_PENDING';
    const until=Date.now()+15000;
    let latest=order;
    while(latest.status!==target&&Date.now()<until){await wait(300);latest=await request(`/orders/${order.id}`,{headers:{Authorization:`Bearer ${accessToken}`}});}
    if(latest.status!==target)throw new Error(`${scenario}: expected ${target}, got ${latest.status}`);
    if(latest.address)throw new Error(`${scenario}: AML did not approve but payment address was assigned`);
    return {id:order.id,status:latest.status,scenario,duplicatePosts:count};
  }));
  const list=await request('/demo/orders',{headers:{'x-demo-key':key}});
  for(const r of runs)if(!list.orders.some(o=>o.id===r.id))throw new Error(`operations list missed ${r.id}`);
  console.log(JSON.stringify({result:'PASS',actor,base,parallelScenarios:runs.length,duplicatePostsPerScenario:count,orders:runs,visibleInOperationsPanel:runs.length},null,2));
}catch(e){console.error(JSON.stringify({result:'FAIL',actor,base,error:e instanceof Error?e.message:String(e)},null,2));process.exitCode=1;}
