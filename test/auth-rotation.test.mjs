import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const dir = mkdtempSync(join(tmpdir(), "wolt-auth-test-"));
const file = join(dir, "fake-keychain.json");
const helper = join(dir, "fake-keychain");
writeFileSync(helper, `#!/bin/sh\ncase "$1" in read) cat "${file}";; write) cat > "${file}";; *) exit 1;; esac\n`);
chmodSync(helper,0o700);
process.env.WOLT_KEYCHAIN_HELPER=helper;
process.env.WOLT_KEYCHAIN_REQUIRED="1";
const jwt = (id, exp) => `e30.${Buffer.from(JSON.stringify({id,exp})).toString("base64url")}.sig`;
const now=Math.floor(Date.now()/1000), old=jwt("old",now-60), fresh=jwt("fresh",now+3600), next=jwt("next",now+3600);
const original={accessToken:old,refreshToken:"fake-old"};
writeFileSync(file,JSON.stringify(original));
let calls=0;
globalThis.fetch=async (url, opts)=>{
  assert.equal(url,"https://authentication.wolt.com/v1/wauth2/access_token");
  assert.equal(opts.redirect,"error");
  const r=opts.body.get("refresh_token"); calls++;
  await new Promise(resolve=>setTimeout(resolve,20));
  if(r==="fake-old")return new Response(JSON.stringify({access_token:fresh,refresh_token:"fake-rotated"}));
  if(r==="fake-rotated")return new Response(JSON.stringify({access_token:next,refresh_token:"fake-latest"}));
  if(r==="fake-import")return new Response(JSON.stringify({access_token:fresh,refresh_token:"fake-import-rotated"}));
  return new Response("rejected",{status:401});
};
try {
 const {getAccessToken,refreshAccessToken,importRefreshToken}=await import("../mcp/lib/auth.js");
 assert.deepEqual(await Promise.all(Array.from({length:8},()=>getAccessToken())),Array(8).fill(fresh));
 assert.equal(calls,1);
 assert.equal(JSON.parse(readFileSync(file)).refreshToken,"fake-rotated");
 assert.equal(await refreshAccessToken(old),fresh); assert.equal(calls,1);
 assert.deepEqual(await Promise.all([refreshAccessToken(fresh),refreshAccessToken(fresh)]),[next,next]); assert.equal(calls,2);
 const before=readFileSync(file,"utf8");
 await assert.rejects(importRefreshToken("fake-invalid"),/401/); assert.equal(readFileSync(file,"utf8"),before);
 await importRefreshToken("fake-import"); assert.equal(JSON.parse(readFileSync(file)).refreshToken,"fake-import-rotated");
 console.log("Auth regression: concurrent rotation, stale 401, atomic owner import passed.");
} finally {rmSync(dir,{recursive:true,force:true});}
