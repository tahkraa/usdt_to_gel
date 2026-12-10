import express,{type Request,type Response,type NextFunction} from 'express';
import {createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {initStore,appTx,providerTx,readState,pool} from './store.js';
import {createOrder,publicOrder,hash,applyAml,applyPayout,freeReserve,AML_SCENARIOS,PAY_SCENARIOS,stable} from './domain.js';
import {quote,units} from './money.js';
import {providerApp,providerTick,demoKey,secret} from './provider.js';
import {workerTick} from './worker.js';
import type {State,Transfer} from './types.js';
const port=Number(process.env.PORT||3000),providerPort=Number(process.env.PROVIDER_PORT||4001);
await initStore();
const app=express();app.disable('x-powered-by');
app.use((req,res,next)=>{res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');next();});
app.post('/api/webhooks/:kind',express.raw({type:'application/json',limit:'32kb'}),async(req,res)=>{
  const expected=createHmac('sha256',secret()).update(req.body).digest();const sig=req.headers['x-signature'];
  if(typeof sig!=='string'||! /^[a-f0-9]{64}$/.test(sig)||!timingSafeEqual(expected,Buffer.from(sig,'hex'))){res.sendStatus(401);return;}
  const b=JSON.parse(req.body.toString());if(req.params.kind!==b.kind){res.sendStatus(400);return;}
  await appTx(s=>{if(b.kind==='aml')applyAml(s,b.orderId,b.report);else if(b.kind==='payout')applyPayout(s,b.orderId,b.report);else throw new Error('Неизвестный callback');});res.json({ok:true});
});
app.use(express.json({limit:'32kb'}));
const counts=new Map<string,{n:number;until:number}>();
app.use('/api',(req,res,next)=>{const ip=req.ip||'local';const now=Date.now();if(counts.size>10000)for(const [k,v]of counts)if(v.until<now)counts.delete(k);const c=counts.get(ip);if(!c||c.until<now)counts.set(ip,{n:1,until:now+60000});else if(++c.n>600){res.status(429).json({error:'Слишком много запросов'});return;}next();});
app.get('/api/config',(_req,res)=>res.json({network:'TRON',rate:'2.7135',fee:'1.5%, минимум 5 USDT',amlScenarios:AML_SCENARIOS,payScenarios:PAY_SCENARIOS}));
app.post('/api/quotes',(req,res)=>res.json(quote(req.body.amount)));
const requireDemo=(req:Request,res:Response,next:NextFunction)=>req.headers['x-demo-key']===demoKey()?next():res.status(401).json({error:'Неверный ключ демонстратора'});
app.post('/api/orders',async(req,res)=>{
  const b={...req.body};if(req.headers['x-demo-key']!==demoKey()&&(b.amlScenario&&b.amlScenario!=='approve'||b.payScenario&&b.payScenario!=='success')){res.status(403).json({error:'Сценарии ошибок доступны только демонстратору'});return;}
  const r=await appTx(s=>createOrder(s,b,String(req.headers['idempotency-key']||'')));res.status(r.created?201:200).json(publicOrder(r.order));
});
app.get('/api/orders/:id',async(req,res)=>{const s=await readState<State>('app');const o=s.orders[req.params.id];if(!o||o.tokenHash!==hash(String(req.headers.authorization||'').replace(/^Bearer /,''))){res.status(404).json({error:'Заявка недоступна'});return;}res.json({...publicOrder(o),transfers:Object.values(s.transfers).filter(t=>t.to===o.address),monitor:{healthy:s.chainHealthy,lastSync:s.lastChainSync}});});
app.get('/api/demo/reserve',requireDemo,async(_req,res)=>{const s=await readState<State>('app');res.json({balance:s.balance,free:freeReserve(s),spent:s.spent,freeAddresses:s.addresses.filter(a=>!a.orderId).length});});
app.get('/api/demo/orders',requireDemo,async(_req,res)=>{const s=await readState<State>('app');const orders=Object.values(s.orders).sort((a,b)=>b.createdAt-a.createdAt).map(o=>({...publicOrder(o),transfers:Object.values(s.transfers).filter(t=>t.to===o.address)}));res.json({orders});});
app.post('/api/demo/chain-outage',requireDemo,async(req,res)=>{if(typeof req.body.down!=='boolean')throw new Error('down должен быть boolean');await providerTx(s=>{s.chainDown=req.body.down;});res.json({ok:true});});
app.post('/api/demo/transfers',requireDemo,async(req,res)=>{
  const b=req.body,s=await readState<State>('app'),o=s.orders[b.orderId];if(!o?.address){res.status(409).json({error:'Платёжные реквизиты ещё не выданы'});return;}
  const amount=units(b.amount);if(amount<=0n)throw new Error('Сумма должна быть положительной');
  const txid=b.txid||randomUUID();if(typeof txid!=='string'||! /^[\w-]{1,100}$/.test(txid))throw new Error('Некорректный txid');
  const index=Number(b.index||0);if(!Number.isSafeInteger(index)||index<0)throw new Error('Некорректный индекс');
  const network=b.wrongNetwork?'OTHER':'TRON';
  const t:Transfer={key:`${network}:${txid}:${index}`,txid,index,network,contract:b.wrongToken?'OTHER':'DEMO_USDT_TRC20',from:b.wrongSender?'OTHER_SENDER':o.sender,to:o.address,units:amount.toString(),blockTime:b.late?(o.payUntil!+1):Date.now(),confirmed:b.confirmed!==false,success:b.success!==false,seenAt:Date.now()};
  await providerTx(p=>{const previous=p.chain.find(x=>x.key===t.key);if(previous){const {confirmed:c,seenAt:a,...x}=previous;const {confirmed:d,seenAt:z,...y}=t;y.blockTime=x.blockTime;if(stable(x)!==stable(y))throw new Error('CONFLICT: данные события неизменяемы');t.blockTime=previous.blockTime;if(previous.confirmed&&!t.confirmed)throw new Error('Нельзя отменить подтверждение');}p.chain.push(t);});res.status(201).json(t);
});
app.use('/api',(_req,res)=>res.status(404).json({error:'Маршрут не найден'}));
const clientPath=path.resolve(process.cwd(),'dist/client');
app.use(express.static(clientPath));app.get('/',(_req,res)=>res.sendFile(path.join(clientPath,'index.html')));
app.use((e:any,_req:Request,res:Response,_next:NextFunction)=>{const msg=String(e.message||e);res.status(msg.startsWith('CONFLICT:')?409:400).json({error:msg});});
const providerServer=providerApp().listen(providerPort,'127.0.0.1');
const server=app.listen(port,process.env.HOST||'127.0.0.1',()=>console.log(`Customer form http://localhost:${port}`));
const demoPort=Number(process.env.DEMO_PORT||3001);
const demoServer=app.listen(demoPort,process.env.HOST||'127.0.0.1',()=>console.log(`Operations http://localhost:${demoPort}`));
let busy=false;
const timer=setInterval(async()=>{if(busy)return;busy=true;try{await providerTick();await workerTick();}catch(e){console.error('Worker error',e instanceof Error?e.message:e);}finally{busy=false;}},Number(process.env.WORKER_INTERVAL_MS||1000));
async function stop(){clearInterval(timer);server.close();demoServer.close();providerServer.close();await pool.end();process.exit(0);}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
