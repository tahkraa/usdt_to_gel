import pg from 'pg';
import type {State,ProviderState} from './types.js';
export const pool=new pg.Pool({connectionString:process.env.DATABASE_URL||'postgres://exchange:exchange@localhost:5432/exchange'});
export const initial=():State=>({orders:{},tasks:{},transfers:{},addresses:Array.from({length:200},(_,i)=>({address:`DEMO-TRON-NOT-PAYABLE-${String(i+1).padStart(4,'0')}`})),balance:100000000,spent:0,chainCursor:0,chainHealthy:true,lastChainSync:0});
export async function initStore(){
  await pool.query('CREATE TABLE IF NOT EXISTS demo_state (name text PRIMARY KEY, data jsonb NOT NULL)');
  await pool.query(`CREATE TABLE IF NOT EXISTS outbox (
    id text PRIMARY KEY, kind text NOT NULL, order_id text NOT NULL,
    created_at bigint NOT NULL, available_at bigint NOT NULL,
    lease_until bigint NOT NULL DEFAULT 0, attempts integer NOT NULL DEFAULT 0,
    completed_at bigint, last_error text
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS outbox_ready_idx ON outbox(completed_at, available_at, lease_until, created_at)');
  await pool.query('INSERT INTO demo_state VALUES ($1,$2),($3,$4) ON CONFLICT DO NOTHING',['app',JSON.stringify(initial()),'provider',JSON.stringify({jobs:{},failures:{},chain:[],chainDown:false})]);
  // Migrate durable tasks from v1 JSON state without dropping in-flight work.
  const state=await readState<any>('app');
  for(const t of Object.values(state.tasks||{}) as any[]){await pool.query('INSERT INTO outbox(id,kind,order_id,created_at,available_at,lease_until,attempts,last_error) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING',[t.id,t.kind,t.orderId,Date.now(),t.next||Date.now(),t.lease||0,t.attempts||0,t.lastError||null]);}
}
// One locked document per subsystem: deliberately serializes demo writes.
// Network I/O must NEVER run inside this transaction.
export async function transact<T,R>(name:string,fn:(s:T)=>R):Promise<R>{const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query('SELECT data FROM demo_state WHERE name=$1 FOR UPDATE',[name]);const s=r.rows[0].data as T;const result=fn(s);await c.query('UPDATE demo_state SET data=$2 WHERE name=$1',[name,JSON.stringify(s)]);
  // The order mutation and its durable outbox insertion commit together.
  if(name==='app'){
    const st=s as State, now=Date.now();
    for(const t of Object.values(st.tasks))await c.query('INSERT INTO outbox(id,kind,order_id,created_at,available_at,lease_until,attempts,last_error) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING',[t.id,t.kind,t.orderId,now,t.next,t.lease,t.attempts,t.lastError||null]);
    const ids=Object.keys(st.tasks);if(ids.length)await c.query('UPDATE outbox SET completed_at=$2,lease_until=0 WHERE completed_at IS NULL AND id <> ALL($1::text[])',[ids,now]);else await c.query('UPDATE outbox SET completed_at=$1,lease_until=0 WHERE completed_at IS NULL',[now]);
  }
  await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export const appTx=<R>(fn:(s:State)=>R)=>transact('app',fn);
export const providerTx=<R>(fn:(s:ProviderState)=>R)=>transact('provider',fn);
export async function readState<T>(name:string):Promise<T>{return (await pool.query('SELECT data FROM demo_state WHERE name=$1',[name])).rows[0].data;}
export async function claimOutbox(limit=10,leaseMs=15000){const c=await pool.connect();try{await c.query('BEGIN');const now=Date.now();const r=await c.query(`WITH picked AS (SELECT id FROM outbox WHERE completed_at IS NULL AND available_at <= $1 AND lease_until <= $1 ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED) UPDATE outbox o SET lease_until=$3, attempts=o.attempts+1 FROM picked WHERE o.id=picked.id RETURNING o.id,o.kind,o.order_id,o.attempts`,[now,limit,now+leaseMs]);await c.query('COMMIT');return r.rows as {id:string;kind:'aml'|'payout';order_id:string;attempts:number}[];}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function retryOutbox(id:string,attempts:number,error:string,delay:number){await pool.query('UPDATE outbox SET lease_until=0,available_at=$2,last_error=$3 WHERE id=$1 AND completed_at IS NULL',[id,Date.now()+delay,error]);}
