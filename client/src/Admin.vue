<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue';
type Order=any;
const key=ref(localStorage.getItem('gel-admin-key')||''),orders=ref<Order[]>([]),selectedId=ref(''),error=ref(''),loading=ref(false);
const amount=ref('100'),sender=ref('TJRabPrwbZy45sbavfcjinPJC18kjpRTv'),recipient=ref('demo-card-1234'),aml=ref('approve'),pay=ref('success');
const transferAmount=ref('100'),transferTxid=ref(''),confirmed=ref(true),wrongSender=ref(false),wrongToken=ref(false),late=ref(false),chainDown=ref(false);
const pendingOrder=ref<any>(null);
const selected=computed(()=>orders.value.find(o=>o.id===selectedId.value)||null);
const customerUrl=`${location.protocol}//${location.hostname}:3000`;
const amlLabels:Record<string,string>={approve:'Одобрение',reject:'Отказ',review:'Ручное рассмотрение',unknown:'Нет оценки',temporary_failure:'Временные сбои, затем ответ',no_callback:'Без webhook',never:'Без результата',late:'Поздний результат',duplicate:'Повторный webhook',lost_response:'Потерянный ответ'};
const payLabels:Record<string,string>={success:'Успех',reject:'Отказ',lost_response:'Потерянный ответ',never:'Без результата',duplicate:'Повторный webhook',no_callback:'Без webhook'};
const statusLabels:Record<string,string>={AML_PENDING:'Проверка адреса',AML_REJECTED:'Отказ AML',AML_UNAVAILABLE:'AML недоступна',AWAITING_PAYMENT:'Ожидается оплата',PARTIAL_PAYMENT:'Частичная оплата',CONFIRMING:'Подтверждение перевода',PAYOUT_PENDING:'Выплата GEL',COMPLETED:'Завершена',REVIEW_REQUIRED:'Рассмотрение',EXPIRED:'Истекла',NO_LIQUIDITY:'Нет резерва GEL',NO_ADDRESS:'Нет реквизитов'};
function randomId(){return typeof crypto.randomUUID==='function'?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');}
let timer:ReturnType<typeof setInterval>|undefined;
async function api(path:string,body?:any,headers:Record<string,string>={}){const r=await fetch('/api'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','x-demo-key':key.value,...headers},body:body?JSON.stringify(body):undefined});const j=await r.json();if(!r.ok)throw Error(j.error||`HTTP ${r.status}`);return j;}
async function refresh(){if(!key.value)return;try{const r=await api('/demo/orders');orders.value=r.orders;if(selectedId.value&&!orders.value.some(o=>o.id===selectedId.value))selectedId.value='';error.value='';}catch(e){error.value=(e as Error).message;}}
async function create(){loading.value=true;error.value='';try{if(!pendingOrder.value){const accessToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');pendingOrder.value={key:randomId(),body:{amount:amount.value,sender:sender.value,recipient:recipient.value,acceptTerms:true,accessToken,amlScenario:aml.value,payScenario:pay.value}};localStorage.setItem('gel-admin-pending',JSON.stringify(pendingOrder.value));}const o=await api('/orders',pendingOrder.value.body,{'Idempotency-Key':pendingOrder.value.key});localStorage.setItem('gel-admin-key',key.value);localStorage.removeItem('gel-admin-pending');pendingOrder.value=null;await refresh();selectedId.value=o.id;}catch(e){error.value=(e as Error).message;}finally{loading.value=false;}}
function clearPending(){pendingOrder.value=null;localStorage.removeItem('gel-admin-pending');}
function saveKey(){localStorage.setItem('gel-admin-key',key.value);refresh();}
async function addTransfer(){if(!selected.value)return;try{await api('/demo/transfers',{orderId:selected.value.id,amount:transferAmount.value,txid:transferTxid.value||undefined,confirmed:confirmed.value,wrongSender:wrongSender.value,wrongToken:wrongToken.value,late:late.value});transferTxid.value='';await refresh();}catch(e){error.value=(e as Error).message;}}
async function toggleChain(){try{chainDown.value=!chainDown.value;await api('/demo/chain-outage',{down:chainDown.value});}catch(e){chainDown.value=!chainDown.value;error.value=(e as Error).message;}}
function select(o:Order){selectedId.value=o.id;}
onMounted(()=>{pendingOrder.value=JSON.parse(localStorage.getItem('gel-admin-pending')||'null');if(key.value)refresh();timer=setInterval(refresh,2500);});onUnmounted(()=>clearInterval(timer));
</script>
<template>
 <div class="admin-shell">
  <header class="admin-header"><a class="brand" href="/">gel<span>/</span>exchange</a><span class="mode">ЗАЯВКИ</span><a class="quiet customer-link" :href="customerUrl">Клиентская форма ↗</a></header>
  <main class="admin-main">
   <section class="admin-title"><div class="eyebrow">ОПЕРАЦИОННАЯ ПАНЕЛЬ</div><h1>Заявки</h1><p>Состояния, проверки и история этапов обмена.</p></section>
   <section class="admin-grid">
    <div class="card admin-list"><div class="card-head"><h2>История заявок</h2><button class="quiet" @click="refresh">Обновить</button></div>
     <label>Ключ доступа<input v-model="key" type="password" autocomplete="current-password" placeholder="Ключ оператора" @change="saveKey"></label>
     <div v-if="orders.length" class="order-list"><button v-for="o in orders" :key="o.id" class="order-row" :class="{chosen:o.id===selectedId}" @click="select(o)"><span><b>{{statusLabels[o.status]||o.status}}</b><small>{{new Date(o.createdAt).toLocaleString('ru-RU')}}</small></span><span class="order-sum">{{o.quote.amount}} USDT<small>{{o.quote.gel}} GEL</small></span><code>{{o.id.slice(0,8)}}</code></button></div>
     <p v-else class="muted">Заявок пока нет либо требуется ключ доступа.</p>
    </div>
    <div class="card admin-detail" v-if="selected"><div class="card-head"><h2>{{statusLabels[selected.status]||selected.status}}</h2><button class="quiet" @click="selectedId=''">Закрыть</button></div>
      <p class="mono">{{selected.id}}</p><div class="quote"><div><small>Поступление по заявке</small><b>{{selected.quote.amount}} USDT</b></div><div><small>Выплата по курсу</small><strong>{{selected.quote.gel}} <span>GEL</span></strong></div></div>
      <dl class="detail-grid"><dt>Отправитель</dt><dd class="mono">{{selected.sender}}</dd><dt>Получатель GEL</dt><dd>{{selected.recipient}}</dd><dt>AML</dt><dd>{{selected.aml.decision}} · {{selected.aml.state}}</dd><dt>Резерв</dt><dd>{{selected.reserve}}</dd><dt>Адрес оплаты</dt><dd class="mono">{{selected.address||'Пока не назначен'}}</dd><dt>Поступило</dt><dd>{{(Number(selected.received)/1e6).toFixed(6)}} USDT</dd><dt>Выплата</dt><dd>{{selected.payout?.state||'Не создана'}}</dd><dt>Причина</dt><dd>{{selected.reviewReason||'—'}}</dd></dl>
      <section v-if="selected.address" class="simulator"><h3>Событие входящего перевода</h3><p class="muted">Добавьте поступление в эмулятор наблюдателя. Несколько событий позволяют проверить доплату.</p><div class="columns"><label>Сумма USDT<input v-model="transferAmount" inputmode="decimal"></label><label>TxID<input v-model="transferTxid" placeholder="Сгенерировать автоматически"></label></div><div class="checks"><label class="check"><input type="checkbox" v-model="confirmed">Подтверждён</label><label class="check"><input type="checkbox" v-model="wrongSender">Другой отправитель</label><label class="check"><input type="checkbox" v-model="wrongToken">Другой актив</label><label class="check"><input type="checkbox" v-model="late">После срока</label></div><button class="primary" @click="addTransfer">Добавить событие перевода</button></section>
      <button class="quiet" @click="toggleChain">{{chainDown?'Восстановить наблюдение':'Отключить источник блокчейна'}}</button>
      <h3>История этапов</h3><ol class="timeline"><li v-for="(e,i) in selected.events" :key="i"><time>{{new Date(e.at).toLocaleString('ru-RU')}}</time>{{e.message}}</li></ol>
      <details v-if="selected.aml.report"><summary>Отчёт AML</summary><pre>{{JSON.stringify(selected.aml.report,null,2)}}</pre></details><details v-if="selected.transfers?.length"><summary>События переводов ({{selected.transfers.length}})</summary><pre>{{JSON.stringify(selected.transfers,null,2)}}</pre></details>
    </div>
    <div v-else class="card admin-detail"><h2>Создать проверочную заявку</h2><p class="muted">Выберите результат AML, чтобы проверить разрешённый, отклонённый или требующий рассмотрения сценарий.</p>
      <form @submit.prevent="create"><div class="columns"><label>Сумма USDT<input v-model="amount" inputmode="decimal" required :disabled="!!pendingOrder"></label><label>Исход AML<select v-model="aml" :disabled="!!pendingOrder"><option v-for="(label,value) in amlLabels" :key="value" :value="value">{{label}}</option></select></label></div><label>Адрес отправителя TRON<input v-model="sender" required spellcheck="false" :disabled="!!pendingOrder"></label><label>Получатель GEL<input v-model="recipient" required :disabled="!!pendingOrder"></label><label>Результат выплаты<select v-model="pay" :disabled="!!pendingOrder"><option v-for="(label,value) in payLabels" :key="value" :value="value">{{label}}</option></select></label><button class="primary" :disabled="loading||!key">{{loading?'Создаём…':pendingOrder?'Повторить тот же запрос':'Создать заявку с выбранным сценарием'}}</button></form><button v-if="pendingOrder" class="quiet" @click="clearPending">Отменить черновик и изменить данные</button>
      <div class="scenario-shortcuts"><button @click="aml='reject'">AML: отказ</button><button @click="aml='review'">AML: рассмотрение</button><button @click="aml='never'">AML: нет ответа</button></div>
    </div>
   </section><p v-if="error" class="error" role="alert">{{error}}</p>
  </main><footer>Курс 1 USDT = 2,7135 GEL · Комиссия 1,5%, минимум 5 USDT</footer>
 </div>
</template>
