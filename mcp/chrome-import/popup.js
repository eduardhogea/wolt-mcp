"use strict";
const origins=["https://wolt.com/*","https://consumer-api.wolt.com/*"];
const status=document.getElementById("status");
const show=async()=>{const cfg=await chrome.storage.local.get(["enabled","syncStatus","keepTab","lastSync"]);status.textContent=(cfg.syncStatus||"Sincronizare neactivată.")+(cfg.enabled&&cfg.lastSync?"\nUltima verificare confirmată: "+new Date(cfg.lastSync).toLocaleString("ro-RO"):"");if(typeof cfg.keepTab==="boolean")document.getElementById("keepTab").checked=cfg.keepTab;};
async function run(button,fn){button.disabled=true;try{await fn();await show();}catch{status.textContent="Conexiunea nu a fost confirmată. Nu au fost afișate date sensibile.";}finally{button.disabled=false;}}
const connect=document.getElementById("connect");connect.addEventListener("click",()=>run(connect,async()=>{if(!await chrome.permissions.request({origins})){await chrome.storage.local.set({syncStatus:"Accesul nu a fost aprobat."});return;}await chrome.runtime.sendMessage({action:"enable",keepTab:document.getElementById("keepTab").checked});}));
const sync=document.getElementById("sync");sync.addEventListener("click",()=>run(sync,()=>chrome.runtime.sendMessage({action:"sync"})));
const disable=document.getElementById("disable");disable.addEventListener("click",()=>run(disable,()=>chrome.runtime.sendMessage({action:"disable"})));
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&(changes.syncStatus||changes.lastSync))void show();});
void show();
