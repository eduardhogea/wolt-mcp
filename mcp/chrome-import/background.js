import { REQUEST_FILTER,readWoltAccessHeader } from './request-guard.js';
const origins=["https://wolt.com/*","https://consumer-api.wolt.com/*"];
const WOLT="https://wolt.com/",alarmName="wolt-session-check";
const CHECK_MINUTES=5, STALE_MS=8*60*1000, RELOAD_MS=10*60*1000;
let running=false,lastHash=null,checking=false;
async function allowed(){return await chrome.permissions.contains({origins})}
async function settings(){return chrome.storage.local.get(["enabled","keepTab","managedTabId","managedClosed","lastReload","lastSync"]);}
async function status(value,ok=false){await chrome.storage.local.set({syncStatus:value,lastChecked:Date.now(),...(ok?{lastSync:Date.now()}:{})});}
async function ensureAlarm(){if(!await chrome.alarms.get(alarmName))await chrome.alarms.create(alarmName,{periodInMinutes:CHECK_MINUTES});}
async function syncAccess(access){
  if(running)return;running=true;
  try{const cfg=await settings();if(!cfg.enabled||!await allowed())return;
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(access)))).join(',');
    if(hash===lastHash&&Date.now()-(cfg.lastSync||0)<5*60*1000)return;
    const response=await chrome.runtime.sendNativeMessage('com.wolt.shopping_connect',{access});
    if(response?.ok){lastHash=hash;await status('Conectat. Sincronizare automată activă.',true);}
    else{await status('Wolt nu a confirmat sesiunea. Verifică dacă ești autentificat în tabul dedicat.');}
  }catch{await status('Sincronizarea locală nu este disponibilă. Nu au fost afișate date sensibile.');}finally{running=false;}
}
// onSendHeaders is informational only, with no blocking or modifying flags.
// Chrome may omit protected headers; if it does, do not bypass that boundary.
chrome.webRequest.onSendHeaders.addListener(details=>{const access=readWoltAccessHeader(details);if(access)void syncAccess(access);},REQUEST_FILTER,['requestHeaders']);
async function safeManagedTab(cfg){if(!Number.isInteger(cfg.managedTabId))return null;
  try{const t=await chrome.tabs.get(cfg.managedTabId);if(!t.url)return null;const u=new URL(t.url);if(u.origin!=="https://wolt.com"||u.search||u.hash||!/^\/(?:[a-z]{2}\/rou\/timisoara\/?|[a-z]{2}\/?|)$/.test(u.pathname))return null;return t;}catch{return null;}}
async function ensureTab(cfg){if(!cfg.keepTab||cfg.managedClosed)return false;
  if(await safeManagedTab(cfg))return false;
  if(Number.isInteger(cfg.managedTabId)){try{await chrome.tabs.get(cfg.managedTabId);return false}catch{}}
  const t=await chrome.tabs.create({url:WOLT,active:false});await chrome.storage.local.set({managedTabId:t.id,managedClosed:false});return true;
}
export async function check(force=false){
  if(checking||running)return false;checking=true;
  try{
    const cfg=await settings();if(!cfg.enabled||!await allowed())return false;
    await ensureAlarm();
    const age=Date.now()-(cfg.lastSync||0);
    if(!force&&age<STALE_MS)return true;
    if(await ensureTab(cfg)){await status('Aștept o cerere Wolt de citire autentificată din tabul dedicat.');return false;}
    const t=await safeManagedTab(cfg);
    // A user explicitly pressing "Verifică acum" can reload our own exact
    // safe landing tab even when active. Automation never reloads active tabs.
    if(t&&(!t.active||force)&&(force||Date.now()-(cfg.lastReload||0)>RELOAD_MS)){
      await chrome.storage.local.set({lastReload:Date.now()});
      await status('Aștept cererea Wolt autentificată; sesiunea nu este încă verificată.');
      try{await chrome.tabs.reload(t.id);}catch{await status('Tabul Wolt nu a putut fi reîncărcat. Deschide Wolt manual.');}
    }else if(!t){
      await status(cfg.managedClosed?'Tabul dedicat a fost închis. Deschide Wolt sau activează din nou sincronizarea.':'Nu există un tab dedicat Wolt disponibil. Deschide pagina principală Wolt.');
    }else if(t.active){
      await status('Tabul Wolt este activ; nu îl reîncarc automat. Apasă Verifică acum sau reîncarcă pagina.');
    }else{
      await status('Nu a fost observată o cerere Wolt autentificată recent. Verifică dacă ești autentificat.');
    }
    return false;
  }finally{checking=false;}
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name===alarmName)void check().catch(()=>{});});
async function resume(){const cfg=await settings();if(cfg.enabled&&await allowed()){await chrome.alarms.create(alarmName,{periodInMinutes:CHECK_MINUTES});await check();}}
chrome.runtime.onStartup.addListener(()=>{void resume().catch(()=>{});});
chrome.runtime.onInstalled.addListener(()=>{void resume().catch(()=>{});});
// Chrome can clear alarms across restarts or updates; restore on worker wake.
void (async()=>{const cfg=await settings();if(cfg.enabled&&await allowed())await ensureAlarm();})().catch(()=>{});
chrome.tabs.onRemoved.addListener((tabId,info)=>{void (async()=>{const cfg=await settings();if(tabId===cfg.managedTabId&&!info.isWindowClosing)await chrome.storage.local.set({managedTabId:null,managedClosed:true});})()});
chrome.permissions.onRemoved.addListener(()=>{void (async()=>{if(!await allowed()){await chrome.alarms.clear(alarmName);await chrome.storage.local.set({enabled:false,syncStatus:'Sincronizare oprită.'});}})()});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(sender.id!==chrome.runtime.id)return false;
 if(message?.action==='enable'){void (async()=>{try{if(!await allowed()){reply({ok:false});return;}await chrome.storage.local.set({enabled:true,keepTab:!!message.keepTab,managedClosed:false,lastSync:0});await chrome.alarms.create(alarmName,{periodInMinutes:CHECK_MINUTES});await check(true);reply({ok:true});}catch{reply({ok:false})}})();return true;}
 if(message?.action==='sync'){void check(true).then(ok=>reply({ok})).catch(()=>reply({ok:false}));return true;}
 if(message?.action==='disable'){void (async()=>{await chrome.storage.local.set({enabled:false,keepTab:false,syncStatus:'Sincronizare oprită.'});await chrome.alarms.clear(alarmName);await chrome.permissions.remove({origins}).catch(()=>{});reply({ok:true});})();return true;}
 return false;
});
