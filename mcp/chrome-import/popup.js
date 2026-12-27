"use strict";
const button = document.getElementById("connect");
const status = document.getElementById("status");
const origins = ["https://wolt.com/*", "https://authentication.wolt.com/*"];
button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    if (!await chrome.permissions.request({origins})) {
      status.textContent = "Accesul nu a fost aprobat.";
      return;
    }
    const a = await chrome.cookies.get({url:"https://wolt.com/", name:"__wrtoken"});
    const cookie = a || await chrome.cookies.get({url:"https://authentication.wolt.com/", name:"__wrtoken"});
    if (!cookie?.value || !cookie.secure || ![".wolt.com","wolt.com",".authentication.wolt.com","authentication.wolt.com"].includes(cookie.domain)) {
      status.textContent = "Sesiune Wolt negăsită. Deschide contul Wolt în acest profil Chrome.";
      return;
    }
    // Local Chrome native messaging only. No clipboard, logs, network fetch, or storage.
    const response = await chrome.runtime.sendNativeMessage("com.wolt.shopping_connect", {session:cookie.value});
    status.textContent = response?.ok ? "Conectat. Poți elimina extensia." : "Conectarea nu a fost confirmată. Nu au fost afișate date sensibile.";
  } catch {
    status.textContent = "Conectarea locală a eșuat. Nu au fost afișate date sensibile.";
  } finally {
    try { await chrome.permissions.remove({origins}); } catch {}
    button.disabled = false;
  }
});
