<script setup lang="ts">
import {ref,onMounted,onUnmounted,computed} from 'vue';
import QRCode from 'qrcode';
type Order={id:string;status:string;createdAt:number;sender:string;recipient:string;address?:string;payUntil?:number;received:string;reserve:string;quote:{amount:string;gel:string;fee:string;gelMinor:number};aml:{state:string;decision:string};payout?:{state:string};reviewReason?:string;events:{at:number;message:string}[];transfers?:{txid:string;units:string;confirmed:boolean;reason?:string}[];monitor?:{healthy:boolean}};
const amount=ref('100'),sender=ref('TJRabPrwbZy45sbavfcjinPJC18kjpRTv8'),recipient=ref('demo-card-1234'),accepted=ref(false);
const quote=ref<any>(null),order=ref<Order|null>(null),error=ref(''),loading=ref(false),qr=ref(''),tab=ref('exchange');
const adminUrl=`${location.protocol}//${location.hostname}:3001`;
function randomId(){return typeof crypto.randomUUID==='function'?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');}
const access=ref(''),idem=ref(''),pending=ref<any>(null);let interval:ReturnType<typeof setInterval>|undefined;
const labels:Record<string,string>={AML_PENDING:'Проверяем адрес',AML_REJECTED:'AML: обмен отклонён',AML_UNAVAILABLE:'Проверка недоступна',AWAITING_PAYMENT:'Ожидаем USDT',PARTIAL_PAYMENT:'Ожидаем доплату',CONFIRMING:'Подтверждаем перевод',PAYOUT_PENDING:'Выплата GEL',COMPLETED:'Обмен завершён',REVIEW_REQUIRED:'Требуется рассмотрение',EXPIRED:'Срок оплаты истёк',NO_LIQUIDITY:'Недостаточно GEL',NO_ADDRESS:'Нет свободных адресов'};
const status=computed(()=>order.value?labels[order.value.status]||order.value.status:'Новая заявка');
const received=computed(()=>order.value?(Number(order.value.received)/1e6).toFixed(6):'0');
const remaining=computed(()=>order.value?Math.max(0,Number(order.value.quote.amount)-Number(received.value)).toFixed(6):'0');
const steps=computed(()=>[{n:'01',title:'Заявка',done:!!order.value},{n:'02',title:'AML',done:order.value?.aml?.decision==='APPROVED'},{n:'03',title:'Приём USDT',done:!!order.value?.payout},{n:'04',title:'Выплата GEL',done:order.value?.status==='COMPLETED'}]);
async function api(url:string,body?:any,headers:Record<string,string>={}){const r=await fetch('/api'+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...headers},body:body?JSON.stringify(body):undefined});const j=await r.json();if(!r.ok)throw new Error(j.error||r.statusText);return j;}
async function calc(){try{quote.value=await api('/quotes',{amount:amount.value});error.value='';}catch(e){quote.value=null;error.value=String((e as Error).message);}}
async function refresh(){if(!order.value)return;try{order.value=await api('/orders/'+order.value.id,undefined,{Authorization:'Bearer '+access.value});const a=order.value?.address;if(a&&!qr.value)qr.value=await QRCode.toDataURL(a,{width:160,margin:1});}catch(e){error.value=(e as Error).message;}}
async function create(){loading.value=true;error.value='';try{
  if(!pending.value){access.value=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');idem.value=randomId();pending.value={amount:amount.value,sender:sender.value,recipient:recipient.value,acceptTerms:accepted.value,accessToken:access.value,amlScenario:'approve',payScenario:'success'};localStorage.setItem('gel-pending',JSON.stringify({body:pending.value,idem:idem.value}));}
  order.value=await api('/orders',pending.value,{'Idempotency-Key':idem.value});localStorage.setItem('gel-order',JSON.stringify({id:order.value!.id,token:access.value}));localStorage.removeItem('gel-pending');pending.value=null;
}catch(e){error.value=(e as Error).message;}finally{loading.value=false;}}
function newOrder(){order.value=null;qr.value='';access.value='';idem.value='';pending.value=null;accepted.value=false;localStorage.removeItem('gel-order');localStorage.removeItem('gel-pending');error.value='';}
onMounted(async()=>{await calc();try{const p=JSON.parse(localStorage.getItem('gel-pending')||'null');if(p){pending.value=p.body;access.value=p.body.accessToken;idem.value=p.idem;}const saved=JSON.parse(localStorage.getItem('gel-order')||'null');if(saved){access.value=saved.token;order.value=await api('/orders/'+saved.id,undefined,{Authorization:'Bearer '+access.value});await refresh();}}catch{error.value='Не удалось восстановить сохранённую заявку';}interval=setInterval(refresh,1500);});
onUnmounted(()=>clearInterval(interval));
</script>
<template>
  <div class="shell">
    <header><a class="brand" href="/">gel<span>/</span>exchange</a><span class="mode">USDT / GEL</span><a class="quiet" :href="adminUrl">Проверить заявку ↗</a></header>
    <div class="notice"><span class="dot"></span> Поступление USDT и выплата GEL в этой версии моделируются; реальные средства не переводятся.</div>
    <main>
      <section class="intro"><div class="eyebrow">USDT / TRON → GEL</div><h1>Понятные условия.<br><span>Проверяемый обмен.</span></h1><p>Фиксированный курс, предварительная проверка адреса и история каждого этапа заявки.</p><div class="rate"><b>1 USDT = 2,7135 GEL</b><span>50–10 000 USDT · комиссия 1,5%, минимум 5 USDT</span></div></section>
      <section class="workspace">
        <div class="tabs"><button :class="{active:tab==='exchange'}" @click="tab='exchange'">Обмен</button><button :class="{active:tab==='rules'}" @click="tab='rules'">Условия</button></div>
        <div v-if="tab==='rules'" class="card"><h2>До создания заявки</h2><p>Для обмена укажите некастодиальный адрес TRON. Сумма заявки — ожидаемое поступление USDT. Комиссия удерживается из поступления, расходы сети отправителя не входят в сумму заявки.</p><p>Курс и сумма выплаты фиксируются при создании заявки. Платёжные реквизиты появляются после проверки адреса и резервирования GEL. Срок оплаты — 30 минут; доплата с того же адреса возможна до его истечения.</p><p>Переплата, другой отправитель, неподдерживаемый актив и поздний перевод требуют отдельного рассмотрения. Текущая версия не выполняет возвраты. Проверка адреса не подтверждает право владения им.</p><p>Получатель GEL задаётся идентификатором формата demo-card-… . Переводы и выплата в интерфейсе моделируются.</p></div>
        <div v-else-if="!order" class="card"><div class="card-head"><h2>Новый обмен</h2><span>01 / 04</span></div>
          <form @submit.prevent="create">
            <label>Сервис должен получить, USDT<input v-model="amount" @input="calc" inputmode="decimal" required :disabled="!!pending"></label>
            <div class="quote"><div><small>Комиссия сервиса</small><b>{{quote?Number(quote.fee).toLocaleString('ru-RU',{maximumFractionDigits:9}):'—'}} USDT</b></div><div><small>Вы получите</small><strong>{{quote?.gel||'—'}} <span>GEL</span></strong></div></div>
            <label>Адрес отправителя TRON<input v-model="sender" required spellcheck="false" :disabled="!!pending"><small>Только некастодиальный кошелёк. Адрес проверяется до оплаты.</small></label>
            <label>Получатель GEL<input v-model="recipient" required placeholder="demo-card-1234" :disabled="!!pending"><small>Введите идентификатор получателя в формате demo-card-…</small></label>
            <label class="check"><input type="checkbox" v-model="accepted" :disabled="!!pending">Принимаю условия обмена и подтверждаю, что указал верные реквизиты.</label>
            <button class="primary" :disabled="loading||(!pending&&(!quote||!accepted))">{{loading?'Создаём…':pending?'Повторить тот же запрос':'Создать заявку →'}}</button>
            <button v-if="pending" type="button" class="quiet" @click="newOrder">Очистить черновик запроса</button>
          </form>
        </div>
        <div v-else class="card"><div class="card-head"><h2>{{status}}</h2><span class="badge" :class="{good:order.status==='COMPLETED'}">{{order.status==='COMPLETED'?'ГОТОВО':'ЗАЯВКА'}}</span></div>
          <p class="mono">{{order.id}}</p><div class="steps"><div v-for="s in steps" :key="s.n" :class="{done:s.done}"><b>{{s.done?'✓':s.n}}</b><span>{{s.title}}</span></div></div>
          <div class="quote"><div><small>Сумма заявки</small><b>{{Number(order.quote?.amount)}} USDT</b></div><div><small>Выплата</small><strong>{{order.quote?.gel}} <span>GEL</span></strong></div></div>
          <p v-if="order.reviewReason" class="warning">{{order.reviewReason}}. Автоматическое исправление не выполняется.</p>
          <p v-if="order.monitor?.healthy===false" class="warning">Наблюдатель временно не получает данные. Это не означает отсутствие оплаты.</p>
          <div v-if="order.address" class="payment"><img v-if="qr" :src="qr" alt="QR с идентификатором заявки"><div><small>АДРЕС ЗАЯВКИ · TRON</small><p class="mono">{{order.address}}</p><p>До {{new Date(order.payUntil!).toLocaleString('ru-RU')}}</p><p>Зачтено {{received}} USDT<br>Осталось {{remaining}} USDT</p></div></div>
          <p v-else class="muted">Платёжные реквизиты закрыты до положительного решения AML и резервирования GEL.</p>
          <div class="meta"><span>AML: {{order.aml?.decision}}</span><span>Резерв: {{order.reserve}}</span><span v-if="order.payout">Выплата: {{order.payout.state}}</span></div>
          <h3>История</h3><ol class="timeline"><li v-for="(e,i) in order.events" :key="i"><time>{{new Date(e.at).toLocaleTimeString('ru-RU')}}</time>{{e.message}}</li></ol>
          <details v-if="order.transfers?.length"><summary>Переводы ({{order.transfers.length}})</summary><div v-for="t in order.transfers" :key="t.txid" class="transfer"><code>{{t.txid}}</code><p>{{Number(t.units)/1e6}} USDT · {{t.confirmed?'Подтверждён':'Ожидает подтверждения'}} · {{t.reason||'Обнаружен'}}</p></div></details>
          <button class="quiet" @click="newOrder">Создать другую заявку</button>
        </div>
        <p v-if="error" class="error" role="alert">{{error}}</p>
      </section>

    </main><footer>USDT / TRON → GEL<span>Курс фиксируется при создании заявки</span></footer>
  </div>
</template>
