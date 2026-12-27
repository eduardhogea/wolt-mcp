#!/usr/bin/env node
// Native messaging adapter; one session credential in, boolean status out.
// The Chrome host manifest and origin check restrict callers. No token, account
// data, response body or payment info is returned or printed.
import { readSync, writeSync, writeFileSync, renameSync } from "node:fs";
import {join} from "node:path";
import { importBrowserAccessToken } from "../lib/auth.js";
import { getLocation } from "../lib/config.js";
const MAX = 32768;
// One bounded, sanitized health record: no cookie, token, ID, URL, address,
// response body or raw exception. Allows diagnosing owner-initiated sync.
function health(reason){
  if(!process.env.WOLT_STATE_DIR)return;
  try{const file=join(process.env.WOLT_STATE_DIR,"browser-sync-health.json"),tmp=file+".tmp";writeFileSync(tmp,JSON.stringify({checkedAt:new Date().toISOString(),reason}),{mode:0o600});renameSync(tmp,file);}catch{}
}
function readExact(n) {
  const b = Buffer.alloc(n);
  for (let i=0;i<n;) {
    const k=readSync(0,b,i,n-i,null);
    if(k===0) throw new Error("Missing message");
    i+=k;
  }
  return b;
}
function reply(ok) {
  const body=Buffer.from(JSON.stringify({ok}),"utf8");
  const size=Buffer.alloc(4); size.writeUInt32LE(body.length);
  writeSync(1,size); writeSync(1,body);
}
async function run(){
  if (process.platform !== "darwin" || process.argv[2] !== process.env.WOLT_IMPORT_ORIGIN ||
      !/^chrome-extension:\/\/[a-p]{32}\/$/.test(process.argv[2]||"") || !process.env.WOLT_KEYCHAIN_HELPER ||
      process.env.WOLT_KEYCHAIN_REQUIRED !== "1") {health("local_origin_rejected");return false;}
  const n=readExact(4).readUInt32LE();
  if(n<2||n>MAX){health("message_rejected");return false;}
  const body=JSON.parse(readExact(n).toString("utf8"));
  if(!body||Object.keys(body).length!==1||typeof body.access!=="string"||body.access.length<20||body.access.length>16000){health("message_rejected");return false;}
  // This host accepts access credentials only, never refresh cookies. Failed
  // checks cannot replace the existing Keychain entry. No response payload is logged.
  try { const loc=getLocation(); if(!loc){health("delivery_location_missing");return false;}const ok=(await importBrowserAccessToken(body.access,{lat:loc.lat,lon:loc.lon})).accessTokenStored;health(ok?"connected":"keychain_unconfirmed");return ok; }
  catch(e) {const message=String(e?.message||"");const codes=message.match(/^Browser session rejected: HTTP (\d{3})$/);health(codes?`wolt_http_${codes[1]}`:message==="Browser access expired"?"browser_access_expired":message==="Invalid browser access credential"?"access_format_rejected":message.includes("Keychain")?"keychain_unavailable":"verification_failed");return false; }
}
let ok=false;
try { ok=await run(); } catch {health("native_message_failed");}
reply(ok);
