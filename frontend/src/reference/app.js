import {createConfigSync} from './config-sync.js';
import {createAppUpdates} from './app-updates.js';
import {newRouteSets} from './route-sets-file.js';
import {normalizeRouteIds, normalizeRouteOrder} from './route-order.js';
import {editServer} from './server-editor.js';
import {createServerLatency} from './server-latency.js';
import {processIconMarkup,loadProcessIcons} from './process-icons.js';
import {createLatencyMonitor} from './latency-monitor.js';
import {editDNS} from './dns-editor.js';
import {createLogView} from './log-view.js';
import {createRulesDraft} from './rules-draft.js';
import {createRulesView} from './rules-view.js';
import {emptyConfig, bytes, sample, decodeBackup} from './runtime.js';
const paths={grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',server:'M4 3h16v7H4z M4 14h16v7H4z M7 6.5h.01 M7 17.5h.01 M11 6.5h6 M11 17.5h6',rules:'M5 4v12a3 3 0 0 0 3 3h11 M5 8h12 M14 5l3 3-3 3 M16 16l3 3-3 3',globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3a17 17 0 0 1 0 18 17 17 0 0 1 0-18',activity:'M2 12h5l3-9 4 18 3-9h5',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',book:'M12 5v16 M12 5C9 2 5 2 2 4v15c4-2 7-1 10 2 3-3 6-4 10-2V4c-3-2-7-2-10 1',layers:'m12 3 10 6-10 6L2 9z M2 14l10 6 10-6',folder:'M3 5h6l2 3h10v12H3z',help:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4 M12 17h.01',plus:'M12 5v14 M5 12h14',power:'M12 2v10 M6 5a9 9 0 1 0 12 0',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2',down:'M12 3v16 M6 13l6 6 6-6',up:'M12 21V5 M6 11l6-6 6 6',shield:'m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6',link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-3 3 M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l3-3',arrow:'M4 12h16 M14 6l6 6-6 6',refresh:'M20 8A9 9 0 0 0 4 6 M4 2v5h5 M4 16a9 9 0 0 0 16 2 M20 22v-5h-5',check:'M5 12l4 4L19 6',edit:'m15 4 5 5 M4 16 16 4a2 2 0 0 1 4 4L8 20H4z',trash:'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',x:'M6 6l12 12 M6 18 18 6',chevron:'m9 5 7 7-7 7',info:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v6 M12 7h.01',download:'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',upload:'M12 16V4 M7 9l5-5 5 5 M4 16v5h16v-5',code:'m8 6-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',search:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0 M16 16l6 6',pause:'M8 4v16 M16 4v16'};
const icon=n=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[n]||paths.globe}"/></svg>`;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let latencyStorage;try{latencyStorage=window.localStorage;}catch{}
const serverLatency=createServerLatency({measure:async ids=>JSON.parse(await window.APP_API.MeasureServers(ids)),history:async()=>JSON.parse(await window.APP_API.ServerLatencies())},latencyStorage);
function subscriptionName(s){return s.subscription?(state.subscriptions.find(x=>x.id===s.subscription)?.name||'Подписка без названия'):'Вручную'}
function serverLatencyCell(s){const phase=serverLatency.activity(s.id);if(phase==='measuring')return '<span class="latency-skeleton" role="status" aria-busy="true" aria-label="Измеряем задержку"></span>';const r=serverLatency.get(s.id,latencyURL());return r?`<span title="HTTP через VPN → ${esc(latencyURL())}. Последний замер: ${esc(new Date(r.time).toLocaleTimeString())}${r.value<0?' · Проверочный адрес не ответил; это не всегда означает отказ сервера.':''}${connected?'':' · ядро остановлено'}">${latency(r.value)}</span>`:connected?'Не измерено':'Подключитесь для замера'}
function latencyButtonContent(){return serverLatency.refreshing?'<span class="button-spinner" aria-hidden="true"></span>Проверяем…':icon('activity')+'Обновить задержку'}
function updateServerLatency(){
 if(page!=='servers'||serverTab!=='servers')return;
 for(const cell of document.querySelectorAll('[data-server-latency]')){const s=state.servers.find(s=>s.id===cell.dataset.serverLatency);if(s){const html=serverLatencyCell(s);if(cell.innerHTML!==html)cell.innerHTML=html;}}
 const button=document.querySelector('[data-action="latency"]');if(button){button.disabled=serverLatency.refreshing;button.setAttribute('aria-busy',String(serverLatency.refreshing));button.innerHTML=latencyButtonContent();}
}
function refreshServerLatency(){return serverLatency.tick(connected,String(started),state.servers,latencyURL(),updateServerLatency,{probe:page==='servers'&&serverTab==='servers'&&!document.hidden})}
async function refreshAllServerLatency(){if(!connected){toast('Подключитесь для проверки задержки');return;}try{await serverLatency.refresh(connected,String(started),state.servers,latencyURL(),updateServerLatency);}catch(error){toast(error.message);}}

const latencyMonitor=createLatencyMonitor(id=>window.APP_API.TestRunningServerLatency(id),Date.now,id=>serverLatency.get(id,latencyURL()));
const appUpdates=createAppUpdates({api:window.APP_API,current:window.APP_PRODUCT.version,esc,row,showModal,toast,beforeInstall:async()=>{await saveChain;if(lastSaveError)throw Error(lastSaveError);}});
const initial=emptyConfig();
let state=structuredClone(initial);
let loadError='';
try { if(window.APP_API) state=JSON.parse(await window.APP_API.LoadConfig()); } catch(error) { loadError=error.message; }
state=normalizeRouteIds(state);
state.routeOrder=normalizeRouteOrder(state);
let persistedState=structuredClone(state),saveChain=Promise.resolve(),busy=false,polling=false,savesPending=0,saveEpoch=0,lastSaveError="";
const rulesDraft=createRulesDraft(persistedState);
let coreStatus={installed:false,running:false,connections:[],downloadTotal:0,uploadTotal:0,error:loadError};
let traffic=null,history=[],connectionPhase='';
const latencyURL=()=>state.settings.latencyURL||'https://www.gstatic.com/generate_204';
let page='overview',serverTab='servers',filter='',connected=false,range='live',started=0,paused=false,toastTimer;
const navs=[['overview','activity','Статус'],['servers','server','Серверы'],['rules','rules','Правила'],['dns','globe','DNS'],['connections','activity','Соединения'],['logs','book','Логи'],['settings','settings','Настройки']];
const main=document.querySelector('#main'),modal=document.querySelector('#modal');
const logView=createLogView({esc,btn,showModal,field,selectField,getState:()=>state});
const syncConfig=createConfigSync({api:window.APP_API,beforeSync:async()=>{await saveChain;if(lastSaveError)throw Error(lastSaveError);},getRevision:()=>persistedState.revision||0,apply:next=>{state=normalizeRouteIds(next);state.routeOrder=normalizeRouteOrder(state);persistedState=structuredClone(state);rulesDraft.resetFromConfig(persistedState);loadError='';toast('Конфигурация синхронизирована. Предыдущие настройки сохранены в резервной копии.');}});
function configSyncModal(){showModal('Синхронизация по URL','Загрузить полную конфигурацию Yoru по персональной ссылке.',field('Персональный HTTPS URL','configURL',state.configSyncURL||'','Ссылка содержит доступ к VPN. Не передавайте её другим людям.','password')+'<p class="delete-text">Серверы, подписки, правила с их порядком, DNS и параметры маршрутизации будут полностью заменены. Перед заменой Yoru автоматически сохранит предыдущую конфигурацию в config-before-url-sync.json в папке настроек.</p><p class="delete-text">TUN, системный прокси, привязка к сетевому интерфейсу и поведение запуска сохраняются на этом устройстве. Обновление по этой ссылке запускается вручную.</p>',async form=>syncConfig(form.get('configURL')),'Загрузить и заменить','Загрузка…');const input=document.querySelector('[name=configURL]');input.autocomplete='off';input.spellcheck=false;}
function hydrate(){document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon))}
function toast(message){const t=document.querySelector('#toast');t.textContent=message;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),3600)}
function save(){state=normalizeRouteIds(state);state.routeOrder=normalizeRouteOrder(state);const snapshot=structuredClone(state),epoch=saveEpoch;savesPending++;const task=saveChain.then(async()=>{if(epoch!==saveEpoch)return false;if(!window.APP_API)throw Error('Откройте desktop-приложение для сохранения настроек');snapshot.revision=persistedState.revision||0;persistedState=normalizeRouteIds(JSON.parse(await window.APP_API.SaveConfig(JSON.stringify(snapshot))));persistedState.routeOrder=normalizeRouteOrder(persistedState);lastSaveError='';if(savesPending===1){state=structuredClone(persistedState);rulesDraft.onExternalSync(persistedState);}else state.revision=persistedState.revision;return true}).catch(async error=>{saveEpoch++;lastSaveError=error.message;try{if(window.APP_API)persistedState=normalizeRouteIds(JSON.parse(await window.APP_API.LoadConfig()))}catch{}persistedState.routeOrder=normalizeRouteOrder(persistedState);state=structuredClone(persistedState);rulesDraft.onExternalSync(persistedState);render();toast(error.message);return false}).finally(()=>savesPending--);saveChain=task;return task}
function saveRulesSnapshot(merged){const snapshot=normalizeRouteIds(structuredClone(merged));snapshot.routeOrder=normalizeRouteOrder(snapshot);const epoch=saveEpoch;savesPending++;const task=saveChain.then(async()=>{if(epoch!==saveEpoch)throw Error('Сохранение отменено');if(!window.APP_API)throw Error('Откройте desktop-приложение для сохранения настроек');snapshot.revision=persistedState.revision||0;const saved=normalizeRouteIds(JSON.parse(await window.APP_API.SaveConfig(JSON.stringify(snapshot))));saved.routeOrder=normalizeRouteOrder(saved);persistedState=structuredClone(saved);lastSaveError='';if(savesPending===1)state=structuredClone(persistedState);else state.revision=persistedState.revision;return saved;}).catch(async error=>{saveEpoch++;lastSaveError=error.message;try{if(window.APP_API){persistedState=normalizeRouteIds(JSON.parse(await window.APP_API.LoadConfig()));persistedState.routeOrder=normalizeRouteOrder(persistedState);}}catch{}state=structuredClone(persistedState);rulesDraft.onExternalSync(persistedState);toast(error.message);return null;}).finally(()=>savesPending--);saveChain=task;return task}
function upsert(list,item){const index=list.findIndex(x=>x.id===item.id);if(index<0)list.push(item);else list[index]=item;if(list===state.rules||list===state.sets)state.routeOrder=normalizeRouteOrder(state)}
function current(){return state.servers.find(s=>s.id===(connected&&coreStatus.activeServer?coreStatus.activeServer:state.selected))||state.servers[0]}
function btn(text,action,ico,cls=''){if(action==='latency')return `<button class="button ${cls} latency-refresh" data-action="latency" aria-busy="${serverLatency.refreshing}" ${serverLatency.refreshing?'disabled':''}>${latencyButtonContent()}</button>`;if(['add-server','add-subscription','add-rule','add-set'].includes(action)){ico='';cls+=' compact-add'}return `<button class="button ${cls}" data-action="${action}">${ico?icon(ico):''}${text}</button>`}
function toggle(key,value){return `<button class="switch ${value?'on':''}" role="switch" aria-checked="${!!value}" aria-label="${esc(key)}" data-toggle="${key}"></button>`}
function heading(title,sub,action=''){return action?`<div class="page-heading"><span class="section-caption">${title==='Серверы'?'Подключения':title==='Правила'?'Порядок маршрутизации':title==='DNS'?'Разрешение доменов':''}</span><div class="page-actions">${action}</div></div>`:''}
function badge(a){return `<span class="rule-action ${a==='DIRECT'?'direct':a==='REJECT'?'reject':''}">${a==='DIRECT'?'Напрямую':a==='REJECT'?'Блокировать':'Через VPN'}</span>`}
function latency(n){return `<span class="latency ${n>100?'warn':''}">${n>0?n+' мс':n===-1?'Нет ответа':'—'}</span>`}
function navigateNow(p){page=navs.some(n=>n[0]===p)||p==='help'?p:'overview';filter='';render()}
function changePage(p){
 const target=navs.some(n=>n[0]===p)||p==='help'?p:'overview';
 if(page==='rules'&&target!=='rules'&&rulesDraft.isDirty()){
  showModal('Неприменённые изменения правил',`В черновике правил есть изменения (${rulesDraft.changeCount()}). Как поступить перед переходом?`,
   '<p class="delete-text">Вы можете применить изменения к ядру сейчас, отменить черновик или остаться на экране «Правила».</p>',
   async()=>{
    const ok=await applyRulesDraft();
    if(!ok)throw Error(lastSaveError||'Не удалось применить изменения правил');
    navigateNow(target);
    return false;
   },'Применить и перейти','Применяем…');
  const footer=document.querySelector('#modal-form .modal-footer');
  if(footer){
   footer.querySelector('[data-close]').textContent='Остаться';
   footer.insertAdjacentHTML('afterbegin','<button type="button" class="button danger" data-discard-and-leave>Отменить изменения</button>');
   footer.querySelector('[data-discard-and-leave]').onclick=()=>{rulesDraft.discard();modal.close();navigateNow(target);};
  }
  return;
 }
 navigateNow(target);
}
function render(){document.querySelector('#nav').innerHTML=navs.map(([p,i,t])=>`<button class="nav-item ${page===p?'active':''}" data-page="${p}" title="${t}" ${page===p?'aria-current="page"':''}>${icon(i)}<span>${t}</span></button>`).join('');main.dataset.page=page;const openDetails=new Set([...main.querySelectorAll('details')].filter(x=>x.open).map(x=>x.className));main.innerHTML=({overview,servers:serversPage,rules:rulesPage,dns:dnsPage,connections:connectionsPage,settings:settingsPage,logs:logView.page,help:helpPage}[page])();main.querySelectorAll('details').forEach(x=>{if(openDetails.has(x.className))x.open=true});hydrate();}
function chart(){const samples=range==='hour'?history:history.slice(-30);const values=samples.length?samples:[{down:0,up:0},{down:0,up:0}];const max=Math.max(1024,...values.map(v=>Math.max(v.down,v.up)));const points=key=>values.map((v,i)=>`${i*600/Math.max(1,values.length-1)},${110-v[key]/max*100}`).join(' ');return `<div class="chart"><svg viewBox="0 0 600 115" preserveAspectRatio="none" role="img" aria-label="Скорость загрузки и отдачи"><path d="M0 20H600 M0 60H600 M0 100H600" stroke="#ffffff0a" stroke-dasharray="3 5" fill="none"/><polyline points="${points('down')}" fill="none" stroke="#a3b5ff" stroke-width="2" vector-effect="non-scaling-stroke"/><polyline points="${points('up')}" fill="none" stroke="#77758e" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg><div class="chart-axis"><span>${bytes(max)}/с</span><span>${bytes(max/2)}/с</span><span>0</span></div></div><div class="chart-times"><span>${range==='hour'?'История текущей сессии':'Последняя минута'}</span><span>Сейчас</span></div>`}
function overview(){const s=current();return `<div class="status-layout"><section class="connection-surface ${connected?'':'off'}"><div class="connection-caption"><span class="status-dot"></span>${connected?(vpnGroupMode()==='load-balance'?'Балансировка соединений':coreStatus.usingReserve?'Подключён резервный сервер':state.settings.tun||state.settings.systemProxy?'Ядро работает':'TUN и системный прокси выключены'):'Нет подключения'}</div><button class="power-button ${connectionPhase?'is-loading':''}" data-action="connect" ${connectionPhase?'disabled aria-busy="true"':''} aria-label="${connectionPhase||(connected?'Отключить VPN':'Подключить VPN')}">${icon('power')}${connectionPhase?'<span class="connection-spinner" aria-hidden="true"></span>':''}</button><div class="power-label" role="status" aria-live="polite">${connectionPhase||(connected?(state.settings.tun||state.settings.systemProxy?'Подключено':'Ядро запущено'):'Отключено')}</div><div class="uptime"><span id="uptime">${timeString()}</span></div><button class="server-picker" data-page="servers"><span class="flag">${esc(s?.flag||'🌐')}</span><span><strong>${esc(vpnGroupMode()==='load-balance'?'Группа VPN · '+state.servers.length+' серверов':s?.name||'Выбрать сервер')}</strong><small>${esc(s?.protocol||'Добавьте подключение')} · ${esc(s?.transport||'')}</small></span><span class="picker-latency" title="${latencyMonitor.value<0?'Замер не получен. Следующая попытка автоматически. ':''}HTTPS/HTTP через работающий сервер → ${esc(latencyURL())}. Ожидание до 5 с; это не ICMP-пинг.">${vpnGroupMode()==='load-balance'?'Балансировка':!connected?'—':latencyMonitor.value===null?'Замер…':latencyMonitor.value<0?'—':latencyMonitor.value+' мс'}</span>${icon('chevron')}</button><div class="connection-ip">${esc(coreStatus.version||'—')}<span>Версия ядра</span></div></section><section class="traffic-surface"><div class="card-heading"><span class="section-caption">Скорость подключения</span><div class="segmented"><button class="${range==='live'?'selected':''}" data-range="live">Сейчас</button><button class="${range==='hour'?'selected':''}" data-range="hour">За час</button></div></div><div class="traffic-numbers"><div class="traffic-number"><small>${icon('down')}Загрузка</small><strong>${((traffic?.down||0)/1024**2).toFixed(2)}<em>МБ/с</em></strong></div><div class="traffic-number"><small>${icon('up')}Отдача</small><strong>${((traffic?.up||0)/1024**2).toFixed(2)}<em>МБ/с</em></strong></div></div>${chart()}<div class="session-stats"><div><small>Получено</small><span>${bytes(coreStatus.downloadTotal)}</span></div><div><small>Отправлено</small><span>${bytes(coreStatus.uploadTotal)}</span></div><button data-page="connections"><small>Соединения</small><span>${connected?connections.length:0} ${icon('arrow')}</span></button></div></section></div><div class="native-settings status-settings">${row('TUN-режим','Весь трафик приложений',toggle('settings.tun',state.settings.tun))}${row('Системный прокси','Для приложений с поддержкой прокси',toggle('settings.systemProxy',state.settings.systemProxy))}${row('Маршрутизация','Как направлять трафик, поступающий в Mihomo',modeSelect())}</div><div class="status-foot"><div class="core-restart"><button class="button ghost" data-action="restart-core" ${!connected||connectionPhase?'disabled':''} ${connectionPhase==='Перезапуск…'?'aria-busy="true"':''} title="Остановить и снова запустить Mihomo с текущими настройками">${connectionPhase==='Перезапуск…'?'<span class="button-spinner" aria-hidden="true"></span>':icon('refresh')}${connectionPhase==='Перезапуск…'?'Перезапуск…':'Перезапустить ядро'}</button></div><div class="status-foot-actions"><span>${esc(coreStatus.error||(coreStatus.pendingTUN?'Изменения адаптера TUN ожидают перезапуска':coreStatus.pending?'Есть неприменённые настройки':coreStatus.installed?'Mihomo '+coreStatus.version:coreStatus.bundled?'Встроенное ядро готово к первому подключению':'Ядро не установлено'))}</span><button class="text-link" data-page="settings">Настройки ${icon('chevron')}</button></div></div>`}
function modeSelect(){return `<select class="route-select" aria-label="Режим маршрутизации" data-setting="mode">${[['rule','По правилам'],['global','Всё через VPN'],['direct','Всё напрямую']].map(([v,t])=>`<option value="${v}" ${state.settings.mode===v?'selected':''}>${t}</option>`).join('')}</select>`}
function serverBadges(s){
 const tones={VLESS:'blue',VMess:'violet',Hysteria2:'pink',TUIC:'teal',Trojan:'orange',Shadowsocks:'amber',WireGuard:'green',AnyTLS:'cyan'};
 const o=s.options||{},imported=s.transport==='Imported';
 const transport=imported?(o.network||(['Hysteria2','TUIC'].includes(s.protocol)?'QUIC':s.protocol==='WireGuard'?'UDP':'TCP')):({Reality:'TCP',TLS:['Hysteria2','TUIC'].includes(s.protocol)?'QUIC':'TCP',WebSocket:'WS',TCP:'TCP'}[s.transport]||s.transport);
 const security=o['reality-opts']||s.transport==='Reality'?'REALITY':(s.tls!==false&&(o.tls||['TLS','WebSocket'].includes(s.transport)||['Hysteria2','TUIC','Trojan','AnyTLS'].includes(s.protocol))?'TLS':'');
 const tag=(label,tone)=>`<span class="protocol protocol-${tone}">${esc(label)}</span>`;
 return `<span class="server-badges">${tag(s.protocol,tones[s.protocol]||'neutral')}${transport?tag(String(transport).toUpperCase(),'transport'):''}${security?tag(security,security==='REALITY'?'violet':'green'):''}${o.obfs?tag(o.obfs,'amber'):''}</span>`;
}
function serverTable(list){return `<table class="server-table"><thead><tr><th>СЕРВЕР</th><th>ПРОТОКОЛ</th><th>ЗАДЕРЖКА</th><th>ИСТОЧНИК</th><th></th></tr></thead><tbody>${list.map(s=>`<tr class="${state.selected===s.id?'chosen':''}"><td><div class="server-cell"><span class="flag">${esc(s.flag)}</span><div><div class="server-name">${esc(s.name)}</div><div class="server-sub">${esc(s.country)}</div></div></div></td><td>${serverBadges(s)}</td><td><span data-server-latency="${esc(s.id)}">${serverLatencyCell(s)}</span>${connected&&coreStatus.activeServer===s.id?'<div class="server-sub">Используется сейчас</div>':''}</td><td class="muted">${esc(subscriptionName(s))}</td><td><div class="table-actions">${state.selected===s.id?`<span class="selected-server">${icon('check')}Основной</span>`:`<button class="button small ghost" data-select-server="${esc(s.id)}">Сделать основным</button>`}<button class="icon-button" data-edit-server="${esc(s.id)}" aria-label="Изменить ${esc(s.name)}">${icon('edit')}</button>${page==='servers'?`<button class="icon-button" data-delete-server="${esc(s.id)}" aria-label="Удалить ${esc(s.name)}">${icon('trash')}</button>`:''}</div></td></tr>`).join('')}</tbody></table>${!list.length?'<div class="empty">Серверы не найдены. Добавьте сервер по ссылке или вручную.</div>':''}`}
function serversPage(){return heading('Серверы','Ваши подключения и подписки в одном месте.',btn(serverTab==='servers'?'Добавить сервер':'Добавить подписку',serverTab==='servers'?'add-server':'add-subscription','plus','primary'))+`<div class="tabs"><button class="${serverTab==='servers'?'active':''}" data-server-tab="servers">Все серверы <span class="count">${state.servers.length}</span></button><button class="${serverTab==='subscriptions'?'active':''}" data-server-tab="subscriptions">Подписки <span class="count">${state.subscriptions.length}</span></button></div>${serverTab==='servers'?`<div class="toolbar"><input class="search" id="server-search" placeholder="Найти сервер или протокол…" aria-label="Поиск серверов" value="${esc(filter)}">${btn('Обновить задержку','latency','activity','ghost')}</div><div class="native-settings failover-summary">${row('Выбор VPN-сервера','Режим выбора, приоритет серверов и параметры проверки доступности.',`<span class="vpn-group-current">${esc(vpnGroupLabel())}</span>`+btn('Настроить','failover-settings','settings'))}</div><p class="server-sub">HTTP-ответ через VPN, не игровой пинг. Берём результаты фоновой проверки ядра. Серверы без свежего замера проверяем раз в 5 минут, пока открыт этот список; кнопка проверяет все сразу.</p><div class="card table-scroll" id="server-results">${serverTable(filteredServers())}</div>`:`<div class="notice neutral">${icon('info')}Подписка обновляет список серверов по URL. Поддерживаются YAML Mihomo и списки ссылок, включая Base64.</div>${state.subscriptions.map(subscriptionCard).join('')||'<div class="card empty">Подписок пока нет. Добавьте URL вашего провайдера.</div>'}`}`}
function subscriptionUpdated(value){const date=new Date(value);if(!value||!Number.isFinite(date.getTime()))return 'Ещё не обновлялась';return 'Обновлено '+date.toLocaleString('ru-RU',{day:'2-digit',month:'short',...(date.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{}),hour:'2-digit',minute:'2-digit'});}
function subscriptionCard(s){return `<div class="card subscription"><div class="card-heading"><h2>${icon('link')}<span>${esc(s.name)}</span></h2><div class="actions"><button class="button small ghost" data-update-subscription="${esc(s.id)}">${icon('refresh')}Обновить</button><button class="icon-button" data-edit-subscription="${esc(s.id)}" aria-label="Редактировать подписку">${icon('edit')}</button><button class="icon-button" data-delete-subscription="${esc(s.id)}" aria-label="Удалить подписку">${icon('trash')}</button></div></div><div class="url">${esc(s.url)}</div><div class="subscription-footer"><span>${esc(subscriptionUpdated(s.updated))}</span><span>Автообновление: каждые ${esc(s.interval)} ч</span></div></div>`}
function filteredServers(){return state.servers.filter(s=>`${s.name} ${s.country} ${s.protocol} ${subscriptionName(s)}`.toLowerCase().includes(filter.toLowerCase()))}
function row(title,description,control){return `<div class="setting-row"><div><strong>${title}</strong><p>${description}</p></div>${control}</div>`}
function dnsPage(){return `<div class="preferences dns-preferences"><section><h2 class="group-label">Разрешение запросов</h2><div class="native-settings">${row('Встроенный DNS','Обрабатывать запросы внутри Mihomo',toggle('dns.enabled',state.dns.enabled))}<div class="setting-row dns-resolution"><div class="dns-resolution-heading"><strong>Режим разрешения</strong><a class="text-link" href="https://wiki.metacubex.one/en/config/dns/" target="_blank" rel="noreferrer">О режимах DNS ↗</a></div><select class="route-select" data-dns-mode aria-label="Режим разрешения DNS"><option value="fake-ip" ${state.dns.mode==='fake-ip'?'selected':''}>Fake-IP · виртуальные IP</option><option value="redir-host" ${state.dns.mode==='redir-host'?'selected':''}>Redir-host · реальные IP</option></select></div>${row('Перехват DNS','Запросы на порт 53 в TUN-режиме',toggle('dns.hijack',state.dns.hijack))}</div></section><section><h2 class="group-label">Серверы и исключения</h2><div class="native-settings">${row('DNS-серверы',`${state.dns.servers.length} основных · ${state.dns.fallback.length} резервных`,btn('Настроить','edit-dns','chevron','ghost'))}${row('Исключения Fake-IP',state.dns.exclusions.map(esc).join(' · ')||'Нет исключений',btn('Изменить','dns-exclusions','chevron','ghost'))}${row('DNS для отдельных доменов',`${state.dns.policies.length} правил`,btn('Настроить','manage-policies','chevron','ghost'))}</div></section></div>`}
let connections=[];
function connectionsPage(){return `<div class="connections-overview" aria-label="Статистика соединений"><div class="connection-metric connections-active">${icon('activity')}<div><small>Активные соединения</small><strong>${connected?connections.length:0}</strong></div></div><div class="connection-metric connections-down">${icon('down')}<div><small>Загружено за сессию</small><strong>${bytes(coreStatus.downloadTotal)}</strong></div></div><div class="connection-metric connections-up">${icon('up')}<div><small>Отправлено за сессию</small><strong>${bytes(coreStatus.uploadTotal)}</strong></div></div><span class="connections-live ${connected?'':'off'}"><span aria-hidden="true"></span>${connected?'Обновляется автоматически':'Нет подключения'}</span></div><div class="toolbar connections-toolbar"><input class="search" id="connection-search" placeholder="Приложение, домен или IP…" aria-label="Поиск соединений" value="${esc(filter)}"><span class="subtitle">Нажмите на соединение для деталей</span></div><div class="card table-scroll" id="connection-results">${connectionTable()}</div>`}
function connectionTable(){queueMicrotask(()=>loadProcessIcons(window.APP_API));let cs=connected?connections.filter(c=>`${c.app} ${c.host} ${c.ip}`.toLowerCase().includes(filter.toLowerCase())):[];return `<table class="server-table connections-table"><thead><tr><th>ПРИЛОЖЕНИЕ / АДРЕС</th><th>МАРШРУТ</th><th>ЗАГРУЖЕНО</th><th>ОТПРАВЛЕНО</th><th></th></tr></thead><tbody>${cs.map(c=>`<tr><td><div class="server-cell">${processIconMarkup(c.processPath,esc)}<div><div class="server-name" title="${esc(c.processPath||c.app)}">${esc(c.app?.split(/[\\/]/).pop()||'Неизвестный процесс')}</div><div class="server-sub">${esc(c.host)} · ${esc(c.type)}</div></div></div></td><td>${badge(c.action)}</td><td class="mono muted">${c.down}</td><td class="mono muted">${c.up}</td><td><div class="table-actions"><button class="button ghost connection-rule-button" data-connection-rule="${esc(c.id)}" ${!c.app?'disabled':''} title="Создать правило для приложения">${icon('plus')}В правила</button><button class="icon-button" data-connection="${esc(c.id)}" aria-label="Детали ${esc(c.host)}">${icon('chevron')}</button></div></td></tr>`).join('')}</tbody></table>${!cs.length?`<div class="empty">${connected?'Соединения не найдены':'VPN отключён. Подключитесь на странице обзора.'}</div>`:''}`}
function settingsPage(){return `<div class="preferences">${appUpdates.markup()}<div class="group-label">Ядро Mihomo</div><section class="native-settings">${row('Версия ядра',esc(coreStatus.version||(coreStatus.bundled?'Встроено в приложение':'Не установлено')),btn(coreStatus.installed||coreStatus.bundled?'Обновить':'Скачать','install-core','download','ghost'))}${row('Состояние',esc(coreStatus.error||(coreStatus.running?'Работает':'Остановлено')),`<button class="button ghost" data-page="logs">${icon('code')}Открыть логи</button>`)}${row('Системный прокси','Восстановить настройки после аварийного завершения',btn('Восстановить','recover-proxy','refresh','ghost'))}</section><div class="group-label">Проверка задержки</div><section class="native-settings">${row('Контрольный адрес',esc(latencyURL()),btn('Изменить','latency-settings','edit'))}</section><div class="group-label">Запуск и поведение</div><section class="native-settings">${row('Запускать с системой','После входа в Windows или macOS',toggle('settings.autostart',state.settings.autostart))}${row('Запускать свёрнутым','Сразу в трей, без открытия окна',toggle('settings.minimized',state.settings.minimized))}${row('Подключаться при запуске','Последний выбранный сервер',toggle('settings.autoConnect',state.settings.autoConnect))}${row('При закрытии — сворачивать в трей','Подключение остаётся активным',toggle('settings.tray',state.settings.tray))}</section><div class="group-label">Конфигурация</div><section class="native-settings">${row('Синхронизация по URL',state.configSyncURL?'Персональная ссылка сохранена. Обновление заменит конфигурацию.':'Правила, DNS, серверы и подписки по одной ссылке',btn(state.configSyncURL?'Обновить по URL':'Настроить','config-sync','refresh','ghost'))}${row('Экспорт настроек','Серверы, правила и ключи доступа в JSON',btn('Экспорт','export','download','ghost'))}${row('Импорт настроек','Восстановить сохранённую конфигурацию',btn('Импорт','import','upload','ghost'))}${row('Предпросмотр YAML','Полная конфигурация Mihomo',btn('Открыть','yaml','code','ghost'))}</section><div class="about-line"><span class="brandmark">m</span><span>${esc(window.APP_PRODUCT.name)}<span class="muted"> · ${esc(window.APP_PRODUCT.version)}</span></span><button class="text-link" data-action="about">О приложении</button></div></div>`}
function helpPage(){return heading('Документация','Что делает каждая настройка и когда она нужна.')+`<div class="help-grid">${[['shield','TUN или системный прокси?','TUN создаёт виртуальный сетевой адаптер и обрабатывает трафик приложений на уровне сети. Системный прокси работает только с приложениями, которые учитывают настройки прокси ОС. Обычно достаточно одного подходящего режима.','config/inbound/tun/'],['rules','Маршрутизация по правилам','Mihomo проверяет условия сверху вниз до первого совпадения. PROXY отправляет соединение на выбранный сервер, DIRECT — напрямую, REJECT — блокирует. MATCH задаёт маршрут для всего остального.','config/rules/'],['globe','DNS и Fake-IP','DNS переводит имя сайта в IP-адрес. Fake-IP возвращает виртуальный адрес, по которому ядро сохраняет связь с доменом. Добавляйте локальные домены в исключения, если сервисы не работают с виртуальными IP.','config/dns/'],['server','Серверы и подписки','Один сервер можно добавить по ссылке VLESS, Shadowsocks или Trojan, либо вручную. Подписка — URL, по которому клиент получает набор серверов. Не публикуйте ссылки: они могут содержать ваши ключи доступа.','config/proxies/'],['link','Рабочая сеть и другой VPN','Чтобы ресурсы рабочей сети оставались доступными, задайте их DNS отдельно и добавьте корпоративные подсети в исключения TUN. Правило DIRECT выбирает прямой выход, но не заменяет исключения маршрутов адаптера.','config/inbound/tun/'],['activity','Как читать соединения','В списке видны приложение, адрес назначения, объём данных и выбранный маршрут. Карточка соединения показывает сработавшее правило — это помогает понять, почему запрос пошёл через VPN или напрямую.','']].map(([i,t,p,url])=>`<article class="card help-card"><h2>${icon(i)}${t}</h2><p>${p}</p><a href="https://wiki.metacubex.one/${url}" target="_blank" rel="noreferrer">Документация ядра ↗</a></article>`).join('')}</div>`}
function timeString(){if(!connected)return '00:00:00';let secs=Math.floor((Date.now()-started)/1000);return [Math.floor(secs/3600),Math.floor(secs/60)%60,secs%60].map(n=>String(n).padStart(2,'0')).join(':')}
let backdropPress=false,modalSnapshot='',escapeArmed=false;
function modalState(){const f=document.querySelector('#modal-form');if(!f)return '';return JSON.stringify([[...new FormData(f)].map(([k,v])=>[k,String(v)]),[...f.querySelectorAll('[data-value],[data-dns-value],[data-priority-id]')].map(x=>x.dataset.value??x.dataset.dnsValue??x.dataset.priorityId),[...f.querySelectorAll('input:not([name]),textarea:not([name])')].map(x=>x.value)])}
function modalDirty(){return modalSnapshot!==''&&modalState()!==modalSnapshot}
function warnUnsaved(){const error=document.querySelector('#form-error');if(error)error.textContent='Есть несохранённые изменения. Нажмите «Отмена», чтобы закрыть без сохранения, или Esc ещё раз.'}
function showModal(title,sub,body,submit,label='Сохранить',pendingLabel='Сохранение…'){document.querySelector('#modal-body').innerHTML=`<form id="modal-form"><div class="modal-head"><div><h2>${title}</h2><p>${sub}</p></div><button type="button" class="icon-button dialog-close" data-close aria-label="Закрыть">${icon('x')}</button></div><div class="modal-content"><div id="form-error" class="form-error" role="alert"></div>${body}</div><div class="modal-footer"><button type="button" class="button ghost" data-close>Отмена</button><button class="button primary" type="submit">${label}</button></div></form>`;if(!modal.open)modal.showModal();modalSnapshot='';escapeArmed=false;queueMicrotask(()=>{modalSnapshot=modalState()});document.querySelector('#modal-form').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('[type=submit]');if(button.disabled)return;const previousLabel=button.innerHTML;button.style.minWidth=button.getBoundingClientRect().width+'px';button.disabled=true;button.setAttribute('aria-busy','true');button.textContent=pendingLabel;form.querySelectorAll('[data-close]').forEach(b=>b.disabled=true);const preventCancel=e=>e.preventDefault();modal.addEventListener('cancel',preventCancel);try{const before=JSON.stringify(state);const submitResult=await submit(new FormData(form));if(submitResult!==false&&JSON.stringify(state)!==before&&!await save())throw Error(lastSaveError||'Настройки не сохранены');modal.close();render()}catch(err){const error=form.querySelector('#form-error');if(error)error.textContent=err.message}finally{button.disabled=false;button.removeAttribute('aria-busy');button.style.minWidth='';button.innerHTML=previousLabel;form.querySelectorAll('[data-close]').forEach(b=>b.disabled=false);modal.removeEventListener('cancel',preventCancel)}}}
function field(label,name,value='',help='',type='text',required=true){return `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${required?'required':''} ${type==='number'?'min="1" max="65535"':''}>${help?`<small>${help}</small>`:''}</label>`}
function selectField(label,name,options,value){return `<label class="field"><span>${label}</span><select name="${name}">${options.map(([v,t])=>`<option value="${v}" ${value===v?'selected':''}>${t}</option>`).join('')}</select></label>`}
function textArea(label,name,value,help){return `<label class="field"><span>${label}</span><textarea name="${name}" spellcheck="false">${esc(value)}</textarea><small>${help}</small></label>`}
function serverModal(id,method='link'){let s=state.servers.find(x=>x.id===id);if(s){editServer({server:s,getState:()=>state,showModal,field,selectField,esc,upsert});return;}if(s&&['VMess','TUIC','AnyTLS','WireGuard'].includes(s.protocol)){showModal('Параметры '+s.protocol,'Исходные параметры сохраняются при импорте. Для замены добавьте новый конфиг.',field('Название','name',s.name)+`<pre class="code-preview">${esc(s.host)}:${s.port} · ${esc(s.protocol)}</pre>`,f=>{state.servers.find(x=>x.id===id).name=f.get('name').trim()});return;}if(s)method='manual';showModal(s?'Изменить сервер':'Добавить сервер','Параметры подключения остаются на этом устройстве.',`${!s?`<div class="segmented form-tabs"><button type="button" data-server-method="link" class="${method==='link'?'selected':''}">По ссылке</button><button type="button" data-server-method="manual" class="${method==='manual'?'selected':''}">Вручную</button></div>`:''}${method==='link'?textArea('Ссылка или конфигурация сервера','link','','vless://, vmess://, tuic://, anytls://, trojan://, ss://, hy2://; также WireGuard .conf или YAML proxies с одним сервером.')+field('Название (необязательно)','name','','Оставьте пустым, чтобы взять название из ссылки.','text',false):`${field('Название сервера','name',s?.name||'')}${selectField('Протокол','protocol',[['VLESS','VLESS'],['Shadowsocks','Shadowsocks'],['Trojan','Trojan'],['Hysteria2','Hysteria2']],s?.protocol||'VLESS')}<div class="field-grid">${field('Адрес сервера','host',s?.host||'','Домен или IP, без https://')}${field('Порт','port',s?.port||443,'','number')}</div>${field('UUID / пароль','secret',s?.secret||'','Для VLESS — UUID; для остальных протоколов — пароль.','password',false)}${selectField('Транспорт / защита','transport',[['Reality','Reality'],['TLS','TLS'],['TCP','TCP'],['WebSocket','WebSocket'],['Imported','Из подписки']],s?.transport||'Reality')}<details class="advanced-details"><summary>Дополнительные параметры</summary>${field('Имя сервера TLS (SNI)','sni',s?.sni||'','','text',false)}${field('Публичный ключ Reality','publicKey',s?.publicKey||'','','text',false)}${field('Short ID Reality','shortId',s?.shortId||'','','text',false)}${field('Метод шифрования Shadowsocks','cipher',s?.cipher||'aes-128-gcm','Используется только для Shadowsocks.','text',false)}${field('VLESS flow','flow',s?.flow||'','Например, xtls-rprx-vision','text',false)}${field('TLS fingerprint','fingerprint',s?.fingerprint||'chrome','','text',false)}${field('WebSocket path','path',s?.path||'/','','text',false)}${field('WebSocket Host','wsHost',s?.wsHost||'','','text',false)}${field('ALPN','alpn',s?.alpn||'','Через запятую','text',false)}${field('Страна / расположение','country',s?.country||'Свой сервер','','text',false)}</details>`}`,async f=>{let item;if(method==='link'){if(!window.APP_API)throw Error('Откройте desktop-приложение');item=JSON.parse(await window.APP_API.ParseServerLink(f.get('link')));if(f.get('name').trim())item.name=f.get('name').trim()}else{const host=f.get('host').trim();if(/[\s/]/.test(host))throw Error('Укажите домен или IP без протокола и пути.');item=Object.fromEntries(f);item.port=Number(item.port);item.flag=s?.flag||'🌐';item.latency=s?.latency||0;}if(s?.tls!==undefined)item.tls=s.tls;if(s?.options)item.options=s.options;if(s?.subscription)item.subscription=s.subscription;item.id=s?.id||crypto.randomUUID();upsert(state.servers,item);if(!state.selected)state.selected=item.id;toast(s?'Сервер сохранён':'Сервер добавлен')},s?'Сохранить':'Добавить сервер')}
function subscriptionModal(id){let s=state.subscriptions.find(x=>x.id===id);showModal(s?'Изменить подписку':'Добавить подписку','Список серверов по URL вашего VPN-провайдера.',field('Название','name',s?.name||'')+field('URL подписки','url',s?.url||'','Используйте HTTPS. Не передавайте ссылку другим людям.','url')+selectField('Обновлять автоматически','interval',[['1','Каждый час'],['6','Каждые 6 часов'],['24','Каждые 24 часа'],['168','Раз в неделю']],s?.interval||'24'),async f=>{let data=Object.fromEntries(f);if(new URL(data.url).protocol!=='https:')throw Error('Укажите защищённый URL, начинающийся с https://.');if(!window.APP_API)throw Error('Откройте desktop-приложение');const item={...data,id:s?.id||crypto.randomUUID(),updated:new Date().toISOString()};const servers=JSON.parse(await window.APP_API.FetchSubscription(JSON.stringify(item)));upsert(state.subscriptions,item);state.servers=[...state.servers.filter(x=>x.subscription!==item.id),...servers];if(!state.servers.some(x=>x.id===state.selected))state.selected=state.servers[0]?.id||'';},'Загрузить и сохранить')}
function validCIDR(s){const [ip,prefix]=s.split('/');return /^\d+$/.test(prefix||'')&&Number(prefix)<=32&&ip.split('.').length===4&&ip.split('.').every(v=>/^\d{1,3}$/.test(v)&&Number(v)<=255)}
function lines(v){return String(v).split('\n').map(s=>s.trim()).filter(Boolean)}
function dnsValid(v){const pinned=v.match(/^([0-9a-fA-F:.]+)#([^#,&\r\n\t]+)$/);if(pinned)return pinned[2].trim()===pinned[2];return /^(https:\/\/|tls:\/\/|quic:\/\/|[0-9a-fA-F:.]+$)/.test(v)}
function dnsModal(){editDNS({state,getState:()=>state,showModal,esc,selectField})}
function exclusionsModal(kind){const dns=kind==='dns',values=dns?state.dns.exclusions:state.settings.routeExclusions||['192.168.0.0/16','10.0.0.0/8','172.16.0.0/12'];showModal(dns?'Исключения Fake-IP':'Исключения маршрутов TUN',dns?'Эти домены будут получать реальные IP-адреса.':'Трафик этих подсетей останется вне виртуального адаптера.','<div class="dns-editor-wide"><p class="dns-input-help">Один адрес или шаблон на строку. Также можно разделять запятыми. Пустой список означает отсутствие дополнительных исключений.</p>'+textArea(dns?'Домены':'IP-подсети','values',values.join('\n'),dns?'+.company.example\n+.home.arpa':'192.168.0.0/16')+'</div>',f=>{const v=String(f.get('values')).split(/[,\n]+/).map(s=>s.trim()).filter(Boolean);if(!dns&&!v.every(validCIDR))throw Error('Проверьте формат IPv4-подсетей.');if(dns)state.dns.exclusions=v;else state.settings.routeExclusions=v;toast('Исключения сохранены')})}
function policyModal(){showModal('DNS для домена','Например, корпоративный DNS для внутренних ресурсов.',field('Домен или шаблон','domain','','+.corp.example — домен и все его поддомены')+field('DNS-сервер','server','','Например, 192.168.1.1'),f=>{if(!dnsValid(f.get('server')))throw Error('Укажите IP или защищённый адрес DNS.');state.dns.policies.push(Object.fromEntries(f));toast('DNS-правило добавлено')})}
function confirmDelete(title,fn){showModal('Удалить '+esc(title)+'?','Это изменит локальную конфигурацию.','<div class="delete-text">Действие нельзя отменить. Перед удалением можно сохранить резервную копию в разделе «Настройки».</div>',()=>{fn();toast('Удалено')},'Удалить');document.querySelector('.modal-footer .primary').className='button danger'}
function connectionModal(id){const c=connections.find(x=>x.id===id);if(!c)return;showModal('Детали соединения',esc(c.host),`<dl class="details-list">${[['Приложение',c.app],['Назначение',c.ip],['Протокол',c.type],['Правило',c.rule],['Маршрут',c.action==='PROXY'?'Через VPN':c.action==='REJECT'?'Блокировать':'Напрямую'],['Загружено',c.down],['Отправлено',c.up]].map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`,()=>{},'Понятно')}
async function yamlPreview(){if(!window.APP_API)throw Error('Откройте desktop-приложение');await saveChain;return window.APP_API.PreviewYAML()}
function exportSettings(){const data={format:'mihomo-desktop',version:1,config:state};const a=document.createElement('a');const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.href=url;a.download='mihomo-settings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('Настройки экспортированы')}
function validateImport(data){return decodeBackup(data)}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;if(d.page){changePage(d.page);return}if(d.close!==undefined){modal.close();return}if(d.toggle&&['settings.tun','settings.systemProxy'].includes(d.toggle)){const key=d.toggle.split('.')[1];void applyStatusSetting(key,!state.settings[key]);return}if(d.toggle){const [obj,k]=d.toggle.split('.');state[obj][k]=!state[obj][k];b.classList.toggle('on',state[obj][k]);b.setAttribute('aria-checked',String(state[obj][k]));save();render();return}if(d.range){range=d.range;render();return}if(d.serverTab){serverTab=d.serverTab;filter='';render();return}if(d.selectServer){void runAction(async()=>{state.selected=d.selectServer;if(!await save())throw Error(lastSaveError);return 'Основной сервер изменён';},b);return}if(d.editServer){serverModal(d.editServer);return}if(d.serverMethod){serverModal(null,d.serverMethod);return}if(d.deleteServer){const s=state.servers.find(s=>s.id===d.deleteServer);confirmDelete('сервер «'+s.name+'»',()=>{state.servers=state.servers.filter(x=>x.id!==s.id);if(state.selected===s.id)state.selected=state.servers[0]?.id||'';if(!state.servers.length)connected=false});return}if(d.editSubscription){subscriptionModal(d.editSubscription);return}if(d.deleteSubscription){confirmDelete('подписку «'+(state.subscriptions.find(s=>s.id===d.deleteSubscription)?.name||'')+'»',()=>{state.subscriptions=state.subscriptions.filter(s=>s.id!==d.deleteSubscription);state.servers=state.servers.filter(s=>s.subscription!==d.deleteSubscription);if(!state.servers.some(s=>s.id===state.selected))state.selected=state.servers[0]?.id||''});return}if(d.deletePolicy!==undefined){confirmDelete('DNS-правило',()=>state.dns.policies.splice(Number(d.deletePolicy),1));return}if(d.connectionRule){const c=connections.find(x=>x.id===d.connectionRule);if(c?.app){navigateNow('rules');rulesView.openAddFromConnection({value:c.app.split(/[\\/]/).pop(),path:c.processPath,action:c.action});}return}if(d.connection){connectionModal(d.connection);return}const acts={'failover-settings':failoverSettingsModal,'latency-settings':groupHealthModal,'group-health':groupHealthModal,'network-settings':networkModal,'manage-policies':policiesModal,about:aboutModal,'add-server':()=>serverModal(),'add-subscription':()=>subscriptionModal(),'edit-dns':dnsModal,'dns-exclusions':()=>exclusionsModal('dns'),'route-exclusions':()=>exclusionsModal('route'),'add-policy':policyModal,connect:()=>{},export:exportSettings,import:()=>document.querySelector('#import-file').click(),yaml:()=>{}};acts[d.action]?.()});
document.addEventListener('change',e=>{const d=e.target.dataset;if(d.setting){if(busy){render();return}void applyStatusSetting(d.setting,e.target.value)}if(d.dnsMode!==undefined){state.dns.mode=e.target.value;save();render()}});
document.addEventListener('input',e=>{if(e.target.id==='server-search'){filter=e.target.value;document.querySelector('#server-results').innerHTML=serverTable(filteredServers())}if(e.target.id==='connection-search'){filter=e.target.value;document.querySelector('#connection-results').innerHTML=connectionTable()}});
document.querySelector('#import-file').addEventListener('change',async e=>{let f=e.target.files[0];if(!f)return;try{if(f.size>2_000_000)throw Error('Файл слишком большой. Максимум — 2 МБ.');const imported=validateImport(JSON.parse(await f.text()));showModal('Импортировать настройки?','Текущая конфигурация будет заменена.',`<p class="delete-text">В файле: ${imported.servers.length} серверов, ${imported.rules.length} правил и ${imported.subscriptions.length} подписок. Перед заменой при необходимости экспортируйте текущие настройки.</p>`,()=>{state=imported;if(!current())connected=false;toast('Настройки импортированы')},'Импортировать')}catch(err){toast(err instanceof SyntaxError?'Файл не является корректным JSON.':err.message)}e.target.value=''});
const outsideModal=e=>{const r=modal.getBoundingClientRect();return e.target===modal&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)};
// A press that starts inside the form and ends on the backdrop is a text selection, not a dismissal.
modal.addEventListener('pointerdown',e=>{backdropPress=outsideModal(e)});
modal.addEventListener('click',e=>{const pressed=backdropPress;backdropPress=false;if(!pressed||!outsideModal(e)||modal.querySelector('[type=submit]:disabled'))return;if(modalDirty()){warnUnsaved();return}modal.close()});
modal.addEventListener('cancel',e=>{if(e.defaultPrevented||modal.querySelector('[type=submit]:disabled')||!modalDirty()||escapeArmed)return;e.preventDefault();escapeArmed=true;warnUnsaved()});
modal.addEventListener('close',()=>{modalSnapshot='';escapeArmed=false});
document.querySelector('.brand').onclick=e=>{e.preventDefault();changePage('overview')};
setInterval(()=>{const el=document.querySelector('#uptime');if(el)el.textContent=timeString()},1000);
const rulesView=createRulesView({
 draft:rulesDraft,
 esc,
 icon,
 toast,
 getCoreStatus:()=>coreStatus,
 getConnected:()=>connected,
 getLoadError:()=>loadError,
 getRoutingApplyText:routingApplyText,
 renderNetworkDetails:routingNetworkPage,
 onApplyDraft:applyRulesDraft,
 onDiscardDraft:()=>{rulesDraft.discard();toast('Изменения черновика отменены');},
 onImportSets:()=>void runAction(importRouteSets),
 onExportSets:()=>void exportRouteSetsWithGuard(''),
 onExportOneSet:id=>void exportRouteSetsWithGuard(id),
 onImportYaml:()=>void runAction(importYamlWithPreview),
 onWorkPreset:()=>void runAction(addWorkPreset),
 onOpenDnsPage:()=>changePage('dns'),
 onReloadConfig:()=>void runAction(async()=>{await window.APP_API.ReloadConfig();await refreshStatus(true);return coreStatus.pendingTUN?'Правила обновлены; изменения TUN ожидают перезапуска':'Конфигурация обновлена';}),
 onResolveConflictReload:async()=>{
  try{
   const fresh=normalizeRouteIds(JSON.parse(await window.APP_API.LoadConfig()));
   fresh.routeOrder=normalizeRouteOrder(fresh);
   persistedState=structuredClone(fresh);
   state=structuredClone(fresh);
   rulesDraft.resetFromConfig(persistedState);
   rulesView.resetUiState();
   render();
   toast('Загружена актуальная конфигурация');
  }catch(e){toast(e.message);}
 },
});
rulesView.bindEvents();
if(!current())connected=false;render();
if(document.modelContext?.registerTool){const lifecycle=new AbortController();window.addEventListener('pagehide',()=>lifecycle.abort(),{once:true});try{Promise.resolve(document.modelContext.registerTool({name:'navigate_vpn_section',description:'Открыть раздел приложения. Не меняет состояние подключения.',inputSchema:{type:'object',properties:{section:{type:'string',enum:['overview','servers','rules','dns','connections','settings','help']}},required:['section'],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:false},execute(input){if(!input||!['overview','servers','rules','dns','connections','settings','help'].includes(input.section))throw Error('Unknown section');changePage(input.section);return {section:page}}},{signal:lifecycle.signal})).catch(()=>{})}catch{}}

function networkModal(){changePage('rules')}
function policiesModal(){const policyRow=p=>`<div class="dns-policy-row"><input class="form-input" name="domain" aria-label="Домен или шаблон" value="${esc(p.domain||'')}" placeholder="+.company.example"><input class="form-input" name="server" aria-label="DNS-сервер" value="${esc(p.server||'')}" placeholder="10.20.0.53"><button type="button" class="icon-button" data-remove-dns-row aria-label="Удалить правило">${icon('trash')}</button></div>`;showModal('DNS для отдельных доменов','Каждая строка связывает домен с конкретным DNS-сервером.',`<div class="dns-editor-wide dns-policy-editor"><div class="dns-policy-help"><p><strong>Домен</strong><span>+.company.example включает поддомены.<br>portal.company.example задаёт точный адрес.</span></p><p><strong>DNS-сервер</strong><span>IP, IP:порт или https://…/dns-query.<br>Подойдёт DNS другого VPN, например Cisco.</span></p></div><div class="dns-policy-labels"><span>Домен или шаблон</span><span>DNS-сервер</span></div><div id="dns-policy-rows">${(state.dns.policies.length?state.dns.policies:[{}]).map(policyRow).join('')}</div><button type="button" class="button" id="add-dns-row">${icon('plus')}Добавить строку</button><p class="dns-input-help">Несколько DNS для домена: добавьте строки с одинаковым доменом. Пустой список использует общие DNS.</p></div>`,()=>{const policies=[];for(const row of document.querySelectorAll('.dns-policy-row')){const domain=row.querySelector('[name=domain]').value.trim(),server=row.querySelector('[name=server]').value.trim();if(!domain&&!server)continue;if(!domain||/\s|:\/\//.test(domain))throw Error('Укажите домен без протокола и пробелов.');if(!dnsValid(server))throw Error('Укажите корректный DNS для '+domain);policies.push({domain,server});}state.dns.policies=policies;});document.querySelector('#add-dns-row').onclick=()=>{const rows=document.querySelector('#dns-policy-rows');rows.insertAdjacentHTML('beforeend',policyRow({}));rows.lastElementChild.querySelector('input').focus()};document.querySelector('#dns-policy-rows').onclick=e=>e.target.closest('[data-remove-dns-row]')?.closest('.dns-policy-row').remove();}
function aboutModal(){showModal(esc(window.APP_PRODUCT.name),'Версия '+esc(window.APP_PRODUCT.version),`<p class="delete-text">Клиент Mihomo для Windows и macOS.</p><p class="delete-text" style="margin-top:14px">Настройки хранятся на этом устройстве. Резервная копия содержит серверы, подписки, правила, DNS и ключи доступа.</p><div class="inline-help">${icon('book')}<a href="https://wiki.metacubex.one/" target="_blank" rel="noreferrer">Документация Mihomo ↗</a></div>`,()=>{},'Понятно')}
document.addEventListener('click',e=>{const b=e.target.closest('[data-window]');if(!b||window.APP_DESKTOP)return;const w=document.querySelector('#app-window');if(b.dataset.window==='maximize'){w.classList.remove('minimized');w.classList.toggle('maximized');b.setAttribute('aria-label',w.classList.contains('maximized')?'Восстановить размер окна':'Развернуть окно')}if(b.dataset.window==='minimize'){w.classList.toggle('minimized');b.setAttribute('aria-label',w.classList.contains('minimized')?'Восстановить окно':'Свернуть окно')}if(b.dataset.window==='close'){w.classList.add('closed');document.querySelector('#restore-window').hidden=false}});
document.querySelector('#restore-window').onclick=()=>{document.querySelector('#app-window').classList.remove('closed','minimized');document.querySelector('#restore-window').hidden=true};
// Embedded modal controls should never submit the enclosing form.
const modalObserver=new MutationObserver(()=>modal.querySelectorAll('button[data-action],button[data-toggle]').forEach(b=>b.type='button'));modalObserver.observe(document.querySelector('#modal-body'),{childList:true,subtree:true});

window.addEventListener('app-error',event=>toast(event.detail));


// Keep the connection button mounted while telemetry changes so hover/focus stay stable.
function updateOverview(){
 if(page!=='overview')return;
 const template=document.createElement('template');template.innerHTML=overview();
 for(const selector of ['.connection-caption','.power-label','.uptime','.server-picker','.connection-ip','.traffic-surface','.status-foot']){
  const target=document.querySelector(selector),source=template.content.querySelector(selector);
  if(target&&source&&target.innerHTML!==source.innerHTML)target.innerHTML=source.innerHTML;
 }
 const button=document.querySelector('.power-button'),source=template.content.querySelector('.power-button');
 if(button&&source){
  button.className=source.className;button.disabled=source.disabled;
  button.setAttribute('aria-label',source.getAttribute('aria-label'));
  if(connectionPhase)button.setAttribute('aria-busy','true');else button.removeAttribute('aria-busy');
  if(button.innerHTML!==source.innerHTML)button.innerHTML=source.innerHTML;
 }
 document.querySelector('.connection-surface')?.classList.toggle('off',!connected);
}
async function refreshStatus(force=false){
 if(!window.APP_API||(!force&&busy)||polling)return;
 polling=true;
 try {
  const next=JSON.parse(await window.APP_API.Status());
  coreStatus=next;connected=next.running;started=next.started||0;
  const applyStatus=document.querySelector('.routing-apply-status');if(applyStatus)applyStatus.textContent=routingApplyText();
  void latencyMonitor.tick(connected,String(started)+':'+latencyURL(),coreStatus.activeServer||state.selected);
  void refreshServerLatency();
  if(!modal.open&&savesPending===0&&next.revision>(persistedState.revision||0)){
   const fresh=normalizeRouteIds(JSON.parse(await window.APP_API.LoadConfig()));
   fresh.routeOrder=normalizeRouteOrder(fresh);
   persistedState=structuredClone(fresh);
   const syncRes=rulesDraft.onExternalSync(persistedState);
   if(rulesDraft.isDirty()){
    if(page==='rules'&&syncRes.action==='conflict')rulesView.rerenderWorkspace();
   }else{
    state=structuredClone(persistedState);
    render();
   }
  }
  traffic=sample(traffic,next);history.push(traffic);if(history.length>1800)history.shift();
  connections=(next.connections||[]).map(c=>({...c,letter:(c.app||'?')[0],down:bytes(c.down),up:bytes(c.up)}));
  if(!busy&&!modal.open&&!document.querySelector('[aria-expanded="true"]')&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)&&(page==='overview'||page==='connections')){if(page==='overview')updateOverview();else render();}
 } catch(error){coreStatus.error=error.message;} finally{polling=false;}
}
async function runAction(action,button){
 if(busy)return;
 if(!window.APP_API){toast('Откройте desktop-приложение');return;}
 busy=true;document.body.classList.add('operation-busy');
 const previous=button?.innerHTML;
 const isRestart=button?.dataset.action==='restart-core';
 const isConnection=button?.dataset.action==='connect'||isRestart;
 if(isConnection){connectionPhase=isRestart?'Перезапуск…':coreStatus.running?'Отключение…':'Подключение…';updateOverview();}
 if(button&&!isConnection){button.style.minWidth=button.getBoundingClientRect().width+'px';button.disabled=true;button.setAttribute('aria-busy','true');button.innerHTML=`<span class="button-spinner" aria-hidden="true"></span>${button.dataset.action==='install-core'?'Обновление…':'Выполняется…'}`;}
 let message='';
 try{await saveChain;message=await action()||'';}catch(error){message=error.message;coreStatus.error=error.message;}
 finally{await refreshStatus(true);connectionPhase='';busy=false;document.body.classList.remove('operation-busy');if(button?.isConnected){button.innerHTML=previous;button.disabled=false;button.removeAttribute('aria-busy');button.style.minWidth='';}if(!modal.open)render();if(typeof message==='string'&&message)toast(message);}
}

document.addEventListener('click',event=>{
 const button=event.target.closest('button');if(!button)return;const d=button.dataset;
 if(busy&&!d.window){event.preventDefault();event.stopImmediatePropagation();return;}
 if(d.action==='latency'){event.preventDefault();event.stopImmediatePropagation();void refreshAllServerLatency();return;}
 const actions={
  'config-sync':configSyncModal,
  'import-sets':importRouteSets,
  'export-sets':()=>exportRouteSetsWithGuard(''),
  'work-preset':addWorkPreset,
  'import-yaml':importYamlWithPreview,
  export:async()=>{if(await window.APP_API.ExportBackup())toast('Резервная копия сохранена');},
  import:async()=>{const data=await window.APP_API.ImportBackup();if(!data)return;const imported=JSON.parse(data);showModal('Импортировать настройки?','Текущая конфигурация будет заменена.',`<p class="delete-text">${imported.servers.length} серверов, ${imported.rules.length} правил, ${imported.subscriptions.length} подписок.</p>`,()=>{state=imported;state.revision=persistedState.revision;rulesDraft.resetFromConfig(state);},'Импортировать');},
  connect:async()=>{if(coreStatus.running){await window.APP_API.Stop();return;}if(!state.servers.length){changePage('servers');toast('Добавьте сервер или подписку');return;}if(!coreStatus.installed&&!coreStatus.bundled){showModal('Первое подключение','Для этой сборки нужно скачать ядро Mihomo. После установки подключение продолжится.', '<p>Загрузка с официального GitHub. Файл проверяется по SHA-256.</p>',async()=>{await window.APP_API.InstallCore();await window.APP_API.Start();},'Скачать и подключиться');return;}if(!coreStatus.installed)toast('Подготовка встроенного ядра…');await window.APP_API.Start();},
  'reload-config':async()=>{await window.APP_API.ReloadConfig();await refreshStatus(true);return coreStatus.pendingTUN?'Правила обновлены; изменения TUN ожидают перезапуска':'Конфигурация обновлена';},
   'restart-core':async()=>{await window.APP_API.Stop();await window.APP_API.Start();return 'Ядро перезапущено';},
  'install-core':async()=>{await window.APP_API.InstallCore();return 'Ядро обновлено';},
  'recover-proxy':async()=>{await window.APP_API.RecoverProxy();toast('Настройки прокси восстановлены');},
  yaml:async()=>showModal('Конфигурация Mihomo','Контроллер и его секрет назначаются при запуске.',`<pre class="code-preview">${esc(await yamlPreview())}</pre>`,()=>{},'Закрыть'),
  'log-open-folder':async()=>window.APP_API.OpenLogsFolder(),
  'log-settings':async()=>logView.settings(),
 };
 let action=actions[d.action];
 if(d.exportSet)action=()=>exportRouteSetsWithGuard(d.exportSet);
 if(d.updateSubscription)action=async()=>{state=normalizeRouteIds(JSON.parse(await window.APP_API.UpdateSubscription(d.updateSubscription)));state.routeOrder=normalizeRouteOrder(state);persistedState=structuredClone(state);rulesDraft.onExternalSync(persistedState);toast('Подписка обновлена');};
 if(action){event.preventDefault();event.stopImmediatePropagation();void runAction(action,button);}
},true);
if(loadError)toast(loadError);
await refreshStatus();
setInterval(refreshStatus,2000);
setTimeout(()=>void appUpdates.start(),5000);

async function applyRulesDraft(){
 rulesView.rerenderWorkspace();
 const result=await rulesDraft.apply(saveRulesSnapshot);
 if(result.saved){
  await refreshStatus(true);
  rulesView.rerenderWorkspace();
  toast(coreStatus.pendingTUN?'Маршруты обновлены. Изменения адаптера TUN вступят в силу после перезапуска':connected?'Применено к новым соединениям':'Сохранено, вступит в силу при подключении');
  return true;
 }
 rulesView.rerenderWorkspace();
 return false;
}

async function exportRouteSetsWithGuard(setId=''){
 if(!window.APP_API?.ExportRouteSets){toast('Экспорт доступен в desktop-приложении');return;}
 if(rulesDraft.isDirty()){
  showModal('Экспорт наборов','В черновике есть неприменённые изменения. Экспорт читает сохранённые наборы.',
   '<p class="delete-text">Применить изменения перед экспортом или экспортировать текущую сохранённую версию?</p>',
   async()=>{
    const ok=await applyRulesDraft();
    if(!ok)throw Error(lastSaveError||'Не удалось применить изменения');
    if(await window.APP_API.ExportRouteSets(setId))toast(setId?'Набор экспортирован':'Наборы экспортированы');
    return false;
   },'Применить и экспортировать','Применяем…');
  const footer=document.querySelector('#modal-form .modal-footer');
  if(footer){
   footer.insertAdjacentHTML('afterbegin','<button type="button" class="button" data-export-saved-only>Экспортировать сохранённое</button>');
   footer.querySelector('[data-export-saved-only]').onclick=async()=>{
    modal.close();
    try{if(await window.APP_API.ExportRouteSets(setId))toast(setId?'Набор экспортирован':'Наборы экспортированы');}catch(e){toast(e.message);}
   };
  }
  return;
 }
 if(await window.APP_API.ExportRouteSets(setId))toast(setId?'Набор экспортирован':'Наборы экспортированы');
}

async function addWorkPreset(){
 if(!window.APP_API?.WorkPreset){toast('Шаблон доступен в desktop-приложении');return;}
 const item=JSON.parse(await window.APP_API.WorkPreset());
 rulesView.openWorkPresetInDraft(item);
}

async function importYamlWithPreview(){
 if(!window.APP_API?.ImportYAML){toast('Импорт YAML доступен в desktop-приложении');return;}
 const data=await window.APP_API.ImportYAML();
 if(!data)return;
 const result=JSON.parse(data);
 const next=result.config;
 const modeName=m=>({rule:'По правилам',global:'Всё через VPN',direct:'Всё напрямую'}[m]||m||'По правилам');
 const diffRows=[
  ['Серверы',state.servers.length,next.servers?.length||0],
  ['Подписки',state.subscriptions.length,next.subscriptions?.length||0],
  ['Правила',state.rules.length,next.rules?.length||0],
  ['Наборы',(state.sets||[]).length,(next.sets||[]).length],
  ['DNS-серверы',(state.dns?.servers||[]).length,(next.dns?.servers||[]).length],
  ['Режим',modeName(state.settings?.mode),modeName(next.settings?.mode)],
 ];
 const draftNote=rulesDraft.isDirty()?'<p class="form-error">Внимание: несохранённый черновик правил будет заменён импортированной конфигурацией.</p>':'';
 const warningsHtml=(result.warnings||[]).length?`<div class="yaml-warnings"><strong>Предупреждения импорта</strong><ul>${result.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul></div>`:'';
 showModal('Импорт конфигурации Mihomo (.yaml)','Импорт заменяет всю текущую конфигурацию: серверы, DNS и правила.',
  `${draftNote}<table class="yaml-diff-table"><thead><tr><th>Раздел</th><th>Было</th><th>Станет</th></tr></thead><tbody>${diffRows.map(([k,a,b])=>`<tr><td>${esc(k)}</td><td class="muted">${esc(a)}</td><td><strong>${esc(b)}</strong></td></tr>`).join('')}</tbody></table>${warningsHtml}<p class="delete-text">Перед заменой можно сохранить резервную копию в разделе «Настройки».</p>`,
  ()=>{
   state=normalizeRouteIds(next);
   state.routeOrder=normalizeRouteOrder(state);
   state.revision=persistedState.revision;
   rulesDraft.resetFromConfig(state);
  },'Заменить конфигурацию');
 document.querySelector('#modal-form .modal-footer .primary')?.classList.add('danger');
}

function routingApplyText(){return coreStatus.pendingTUN?'Правила обновлены. Изменения адаптера TUN применятся после перезапуска ядра.':connected?'Изменения правил копятся в черновике и применяются одной операцией. Открытые соединения сохраняют прежний маршрут.':'Изменения правил сохраняются в черновик и вступят в силу при подключении.'}
function routingNetworkPage(){const exclusions=state.settings.routeExclusions||[];return `<details class="route-network-details"><summary>Параметры сети и TUN</summary><section class="rules-network"><div class="native-settings rules-exclusions">${row('Подсети вне адаптера','Обход TUN: трафик направляется по маршрутам ОС.',btn('Изменить','route-exclusions','edit'))}<div class="tun-exclusions">${exclusions.length?exclusions.map(cidr=>`<code>${esc(cidr)}</code>`).join(''):'Нет отдельных исключений'}</div></div><div class="native-settings rules-processing">${row('Определение домена','Sniffer для HTTP, TLS и QUIC',toggle('settings.sniffer',state.settings.sniffer))}${row('IPv6','Соединения и DNS-ответы IPv6',toggle('settings.ipv6',state.settings.ipv6))}</div></section></details>`}
function rulesPage(){return rulesView.renderPage();}

document.addEventListener('click',event=>{const anchor=event.target.closest('a[href]');if(!anchor||!window.APP_API)return;const url=new URL(anchor.href,location.href);if(!['http:','https:'].includes(url.protocol)||url.origin===location.origin)return;event.preventDefault();event.stopImmediatePropagation();void window.APP_API.OpenExternalURL(url.href).catch(error=>toast(error.message));},true);



function vpnGroupMode(){return state.settings.groupMode||(state.settings.failover===false?'select':'fallback')}
function vpnGroupLabel(){return {'select':'Ручной выбор','fallback':'Резерв по приоритету','url-test':'Минимальная задержка','load-balance':'Балансировка соединений'}[vpnGroupMode()]}
function ruleDestination(r){if(r.action!=='PROXY'||!r.target)return '';return r.target==='@fastest'?'Минимальная задержка':state.servers.find(s=>s.id===r.target)?.name||'Сервер удалён · блокировка'}
function healthFields(){return `<section class="group-health" id="group-health"><h3 id="health-heading">Проверка серверов</h3>${field('Адрес для проверки серверов','healthURL',latencyURL(),'HTTP-запрос через VPN, не пинг до игры. Если этот адрес недоступен, проверка завершится без ответа.','url')}<button type="button" class="text-link" data-default-health-url>Использовать стандартный адрес</button><div class="health-timing-grid"><div id="health-interval-field">${field('Проверять серверы каждые, сек.','healthInterval',state.settings.healthInterval||30,'Период фоновых проверок · от 10 до 3600 сек.','number')}</div>${field('Ждать ответа не дольше, мс','healthTimeout',state.settings.healthTimeout||5000,'После этого времени попытка считается неудачной · от 1000 до 30000 мс.','number')}<div id="health-tolerance-field">${field('Менять сервер при выигрыше, мс','healthTolerance',state.settings.healthTolerance??50,'Например, 50: не переключаться ради улучшения с 120 до 100 мс.','number')}</div></div><p id="fastest-rule-note" class="dns-input-help" hidden>Допуск и фоновые проверки также используются отдельными правилами с выбором по минимальной задержке.</p><div id="health-lazy-field"><label class="set-toggle"><span><strong>Пауза проверок, пока группа не используется</strong><small>Включено: если трафик не направляется в эту группу, ядро может пропускать её проверки. Выключено: проверяет постоянно. Замеры в списке серверов работают отдельно.</small></span><input type="checkbox" role="switch" name="healthLazy" ${state.settings.healthLazy?'checked':''}><span class="set-toggle-track" aria-hidden="true"></span></label></div></section>`}

function groupHealthModal(){failoverSettingsModal();requestAnimationFrame(()=>document.querySelector('#group-health')?.scrollIntoView({block:'start'}))}
function orderedServers(){const ids=[state.selected,...(state.settings.serverOrder||[]),...state.servers.map(s=>s.id)];return [...new Set(ids)].map(id=>state.servers.find(s=>s.id===id)).filter(Boolean)}
function failoverSettingsModal(){
 const ordered=orderedServers();
 showModal('Выбор VPN-сервера','Настройки применяются без перезапуска ядра и адаптера TUN.',selectField('Режим группы','groupMode',[['select','Ручной выбор'],['fallback','Резерв по приоритету · fallback'],['url-test','Минимальная задержка · url-test'],['load-balance','Балансировка соединений · load-balance']],vpnGroupMode())+`<p class="group-mode-description" id="group-mode-description"></p><div id="balance-options">${selectField('Стратегия балансировки','balanceStrategy',[['consistent-hashing','Один адрес назначения — один сервер'],['round-robin','Соединения по очереди'],['sticky-sessions','Закреплять источник и назначение на 10 минут']],state.settings.balanceStrategy||'consistent-hashing')}</div>`+healthFields()+`<div class="failover-order" id="failover-order">${ordered.map(s=>`<div class="setting-row" data-priority-id="${esc(s.id)}"><span class="priority-number"></span><div class="priority-server"><div class="priority-name-line"><strong>${esc(s.name)}</strong><span class="priority-source">${esc(subscriptionName(s))}</span></div><div class="priority-meta">${serverBadges(s)}<span class="priority-address">${esc(s.host)}:${esc(s.port)}</span></div></div><div class="table-actions"><button type="button" class="icon-button" data-priority-move="-1" aria-label="Поднять ${esc(s.name)}">${icon('up')}</button><button type="button" class="icon-button" data-priority-move="1" aria-label="Опустить ${esc(s.name)}">${icon('down')}</button></div></div>`).join('')||'<p class="muted">Сначала добавьте серверы.</p>'}</div>`,async f=>{
  for(const [key,min,max] of [['healthInterval',10,3600],['healthTimeout',1000,30000],['healthTolerance',0,1000]]){const n=Number(f.get(key));if(!Number.isInteger(n)||n<min||n>max)throw Error('Проверьте диапазон числовых параметров проверки');}state.settings.groupMode=f.get('groupMode');state.settings.failover=state.settings.groupMode!=='select';state.settings.latencyURL=f.get('healthURL').trim();state.settings.healthInterval=Number(f.get('healthInterval'));state.settings.healthTimeout=Number(f.get('healthTimeout'));state.settings.healthTolerance=Number(f.get('healthTolerance'));state.settings.healthLazy=f.has('healthLazy');state.settings.balanceStrategy=f.get('balanceStrategy');state.settings.serverOrder=[...document.querySelectorAll('[data-priority-id]')].map(el=>el.dataset.priorityId);if(state.settings.serverOrder.length)state.selected=state.settings.serverOrder[0];
  if(!await save())throw Error(lastSaveError);
  await refreshStatus();return false;
 },'Применить');
 for(const[k,min,max]of[['healthInterval',10,3600],['healthTimeout',1000,30000],['healthTolerance',0,1000]]){const input=document.querySelector('#modal-form').elements[k];input.min=min;input.max=max}document.querySelector('[data-default-health-url]').onclick=()=>{document.querySelector('#modal-form').elements.healthURL.value='https://www.gstatic.com/generate_204';};
 const list=document.querySelector('#failover-order');
 const groupMode=document.querySelector('#modal-form').elements.groupMode;
 const updateMode=()=>{
 const mode=groupMode.value,auto=mode!=='select',fastRules=state.rules.some(r=>r.action==='PROXY'&&r.target==='@fastest'),fast=mode==='url-test'||fastRules;
 document.querySelector('#group-mode-description').textContent={select:'Используется первый сервер в списке. Автоматического переключения нет.',fallback:'Используется первый доступный сервер по порядку. При отказе — следующий; после восстановления — возврат к приоритетному.', 'url-test':'Выбирается сервер с наименьшей задержкой до проверочного адреса. Задержка до других сайтов и сервисов может отличаться.', 'load-balance':'Новые соединения распределяются между доступными серверами. Одно соединение использует один сервер.'}[mode];
 document.querySelector('#balance-options').hidden=mode!=='load-balance';
 document.querySelector('#health-heading').textContent=auto?'Параметры проверки серверов':'Замер задержки в интерфейсе';
 document.querySelector('#health-interval-field').hidden=!(auto||fastRules);
 document.querySelector('#health-tolerance-field').hidden=!fast;
 document.querySelector('#health-lazy-field').hidden=!(auto||fastRules);
 document.querySelector('#fastest-rule-note').hidden=!(fastRules&&mode!=='url-test');
 document.querySelector('.health-timing-grid').style.gridTemplateColumns=`repeat(${1+Number(auto||fastRules)+Number(fast)}, minmax(0, 1fr))`;
 };groupMode.addEventListener('change',updateMode);updateMode();
 const update=()=>{[...list.children].forEach((el,i)=>{if(!el.dataset.priorityId)return;el.querySelector('.priority-number').textContent=String(i+1)+'.';el.querySelector('[data-priority-move="-1"]').disabled=i===0;el.querySelector('[data-priority-move="1"]').disabled=i===list.children.length-1})};
 list.onclick=e=>{const b=e.target.closest('[data-priority-move]');if(!b)return;const row=b.closest('[data-priority-id]');if(b.dataset.priorityMove==='-1'&&row.previousElementSibling)list.insertBefore(row,row.previousElementSibling);if(b.dataset.priorityMove==='1'&&row.nextElementSibling)list.insertBefore(row.nextElementSibling,row);update()};update();
}

async function applyStatusSetting(key,value){
 await runAction(async()=>{
  connectionPhase=connected?'Применение…':'';
  state.settings[key]=value;render();
  if(!await save())throw Error(lastSaveError);
 });
}

async function importRouteSets(){
 const data=await window.APP_API.ImportRouteSets();if(!data)return;
 const incoming=JSON.parse(data),added=newRouteSets(rulesDraft.draft.sets||[],incoming);
 if(!added.length){toast('Эти наборы уже добавлены');return;}
 const skipped=incoming.length-added.length;
 showModal('Импорт наборов маршрутизации',`Будет добавлено: ${added.length}${skipped?' · Уже есть: '+skipped:''}. Наборы попадут в черновик.`,
 `<div class="route-set-import">${added.map(set=>`<section class="route-set-preview"><div class="route-set-preview-heading"><strong>${esc(set.name)}</strong><span>${set.enabled?'Включён':'Выключен'} · ${esc({DIRECT:'Напрямую',PROXY:'Через VPN',REJECT:'Блокировать'}[set.action])}</span></div><dl>${[['Домены',set.domains],['Части домена',set.keywords],['DNS',set.resolvers],['Подсети',set.cidrs],['Приложения',set.processes]].filter(([,values])=>values?.length).map(([label,values])=>`<div><dt>${label}</dt><dd>${values.map(esc).join(' · ')}</dd></div>`).join('')}</dl><p>${set.realIP?'Реальные IP':'Общий режим DNS'} · ${set.bypassTUN?'Обход TUN включён':'Без исключений TUN'}</p></section>`).join('')}</div><p class="dns-input-help">Наборы добавятся в конец общего списка перед MATCH в черновик. Нажмите «Применить изменения», чтобы сохранить их в ядро.${state.settings.mode!=='rule'?' Для правил доменов и процессов выберите на странице «Статус» режим «По правилам».':''}</p>`,()=>{
  const inserted=rulesDraft.importSets(added);
  toast(`В черновик добавлено наборов: ${inserted.length}`);
  return false;
 },`Добавить ${added.length}`);
}
