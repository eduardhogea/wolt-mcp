#!/usr/bin/env node
// Native messaging adapter; one session credential in, boolean status out.
// The Chrome host manifest and origin check restrict callers. No token, account
// data, response body or payment info is returned or printed.
import { readSync, writeSync } from "node:fs";
import { setTokens, refreshAccessToken, describeTokens, snapshotTokens, restoreTokens } from "../lib/auth.js";
const MAX = 32768;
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
      process.env.WOLT_KEYCHAIN_REQUIRED !== "1") return false;
  const n=readExact(4).readUInt32LE();
  if(n<2||n>MAX) return false;
  const body=JSON.parse(readExact(n).toString("utf8"));
  if(!body || Object.keys(body).length!==1 || typeof body.session!=="string" ||
    body.session.length<20||body.session.length>16000) return false;
  if(describeTokens().refreshTokenStored) return true; // do not overwrite existing session
  const previous=snapshotTokens();
  try {
    setTokens({refreshToken:body.session});
    await refreshAccessToken();
    return describeTokens().refreshTokenStored;
  }catch{
    restoreTokens(previous);
    return false;
  }
}
let ok=false;
try { ok=await run(); } catch {}
reply(ok);
