"use strict";
const origins=["https://wolt.com/*","https://authentication.wolt.com/*"];
const status=document.getElementById("status");
const show=async()=>{const cfg=await chrome.storage.local.get(["enabled","syncStatus","keepTab"]);status.textContent=cfg.syncStatus||"Sincronizare neactivată.";if(typeof cfg.keepTab==="boolean")document.getElementById("keepTab").checked=cfg.keepTab;};
async function run(button,fn){button.disabled=true;try{await fn();await show();}catch{status.textContent="Conexiunea nu a fost confirmată. Nu au fost afișate date sensibile.";}finally{button.disabled=false;}}
const connect=document.getElementById("connect");connect.addEventListener("click",()=>run(connect,async()=>{if(!await chrome.permissions.request({origins})){await chrome.storage.local.set({syncStatus:"Accesul nu a fost aprobat."});return;}await chrome.runtime.sendMessage({action:"enable",keepTab:document.getElementById("keepTab").checked});}));
const sync=document.getElementById("sync");sync.addEventListener("click",()=>run(sync,()=>chrome.runtime.sendMessage({action:"sync"})));
const disable=document.getElementById("disable");disable.addEventListener("click",()=>run(disable,()=>chrome.runtime.sendMessage({action:"disable"})));
void show();
