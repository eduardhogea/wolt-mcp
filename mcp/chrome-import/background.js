"use strict";
// This extension uses only Wolt's browser-issued short-lived access cookie.
// The official Wolt page owns refresh; no refresh cookie, localStorage, card
// data, another domain, or network API is accessed by the extension.
const origins=["https://wolt.com/*","https://authentication.wolt.com/*"];
const WOLT="https://wolt.com/", AUTH="https://authentication.wolt.com/";
const domains=new Set([".wolt.com","wolt.com",".authentication.wolt.com","authentication.wolt.com"]);
const alarmName="wolt-session-check";
let running=null;
async function allowed(){return await chrome.permissions.contains({origins})}
async function settings(){const x=await chrome.storage.local.get(["enabled","keepTab","managedTabId","managedClosed","lastReload"]);return x;}
async function status(value){await chrome.storage.local.set({syncStatus:value,lastChecked:Date.now()});}
async function accessCookie(){
  if(!await allowed())return null;
  const cookie=(await chrome.cookies.get({url:WOLT,name:"__wtoken"}))||await chrome.cookies.get({url:AUTH,name:"__wtoken"});
  if(!cookie?.secure||!domains.has(cookie.domain)||typeof cookie.value!=="string")return null;
  return cookie;
}
async function sync(){
  if(running)return running;
  running=(async()=>{try{
    const cfg=await settings();if(!cfg.enabled||!await allowed())return false;
    const cookie=await accessCookie();if(!cookie?.value){await status("Deschide Wolt și autentifică-te dacă este necesar.");return false;}
    // Native messaging only. No cookie data is persisted by the extension.
    const response=await chrome.runtime.sendNativeMessage("com.wolt.shopping_connect",{access:cookie.value});
    await status(response?.ok?"Conectat. Sincronizare automată activă.":"Sesiunea nu a putut fi confirmată. Wolt va încerca reînnoirea în tabul dedicat.");
    return !!response?.ok;
  }catch{await status("Conexiunea locală nu este disponibilă. Nu au fost afișate date sensibile.");return false;}})();
  try{return await running}finally{running=null;}
}
async function safeManagedTab(cfg){if(!Number.isInteger(cfg.managedTabId))return null;
  try{const t=await chrome.tabs.get(cfg.managedTabId);if(!t.url)return null;const u=new URL(t.url);if(u.origin!=="https://wolt.com"||u.search||u.hash||!/^\/(?:[a-z]{2}\/rou\/timisoara\/?|[a-z]{2}\/?|)$/.test(u.pathname))return null;return t;}catch{return null;}}
async function ensureTab(cfg){if(!cfg.keepTab||cfg.managedClosed)return;
  // Never create or reload other tabs. This tab is specifically authorized in
  // the popup, stays in the background and can be closed by the owner.
  if(await safeManagedTab(cfg))return;
  if(Number.isInteger(cfg.managedTabId)){try{await chrome.tabs.get(cfg.managedTabId);return}catch{}}
  const t=await chrome.tabs.create({url:WOLT,active:false});await chrome.storage.local.set({managedTabId:t.id,managedClosed:false});
}
async function check(){const cfg=await settings();if(!cfg.enabled||!await allowed())return;
  if(await sync())return;
  const t=await safeManagedTab(cfg);if(t&&!t.active&&Date.now()-(cfg.lastReload||0)>20*60*1000){await chrome.storage.local.set({lastReload:Date.now()});await chrome.tabs.reload(t.id).catch(()=>{});}
}
chrome.cookies.onChanged.addListener(({cookie,removed})=>{if(!removed&&cookie?.name==="__wtoken"&&cookie.secure&&domains.has(cookie.domain))void sync();});
chrome.alarms.onAlarm.addListener(a=>{if(a.name===alarmName)void check();});
chrome.runtime.onStartup.addListener(()=>{void (async()=>{const cfg=await settings();if(cfg.enabled&&await allowed()){await chrome.alarms.create(alarmName,{periodInMinutes:10});await ensureTab(cfg);await sync();}})()});
chrome.tabs.onRemoved.addListener((tabId,info)=>{void (async()=>{const cfg=await settings();if(tabId===cfg.managedTabId&&!info.isWindowClosing)await chrome.storage.local.set({managedTabId:null,managedClosed:true});})()});
chrome.permissions.onRemoved.addListener(()=>{void (async()=>{if(!await allowed()){await chrome.alarms.clear(alarmName);await chrome.storage.local.set({enabled:false,syncStatus:"Sincronizare oprită."});}})()});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(sender.id!==chrome.runtime.id)return false;
 if(message?.action==='enable'){void (async()=>{try{if(!await allowed()){reply({ok:false});return;}await chrome.storage.local.set({enabled:true,keepTab:!!message.keepTab,managedClosed:false});await chrome.alarms.create(alarmName,{periodInMinutes:10});await ensureTab(await settings());const ok=await sync();reply({ok});}catch{reply({ok:false})}})();return true;}
 if(message?.action==='sync'){void sync().then(ok=>reply({ok}));return true;}
 if(message?.action==='disable'){void (async()=>{await chrome.storage.local.set({enabled:false,keepTab:false,syncStatus:"Sincronizare oprită."});await chrome.alarms.clear(alarmName);await chrome.permissions.remove({origins}).catch(()=>{});reply({ok:true});})();return true;}
 return false;
});
