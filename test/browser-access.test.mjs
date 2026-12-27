import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,chmodSync,rmSync} from 'node:fs';
import {join} from 'node:path';import {tmpdir} from 'node:os';
const dir=mkdtempSync(join(tmpdir(),'wolt-browser-access-test-'));
const file=join(dir,'fake-keychain.json'),helper=join(dir,'fake-keychain');
writeFileSync(helper,`#!/bin/sh\ncase "$1" in read) cat "${file}";; write) cat > "${file}";; *) exit 1;; esac\n`);chmodSync(helper,0o700);
const before={accessToken:'fake-old-access-credential-xxyyzz',refreshToken:'fake-independent-refresh'};writeFileSync(file,JSON.stringify(before));
process.env.WOLT_KEYCHAIN_HELPER=helper;process.env.WOLT_KEYCHAIN_REQUIRED='1';
let calls=0;
globalThis.fetch=async (url,opts)=>{calls++;assert(url.startsWith('https://consumer-api.wolt.com/order-xp/web/v1/pages/baskets?'));assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');return new Response('{}',{status:opts.headers.authorization.includes('valid-browser-cookie')?200:401});};
try{
 const {importBrowserAccessToken,refreshAccessToken,getAccessToken,describeTokens}=await import('../mcp/lib/auth.js');
 await assert.rejects(importBrowserAccessToken('fake-rejected-access-credential-qualified',{lat:1,lon:1}),/401/);assert.deepEqual(JSON.parse(readFileSync(file)),before);
 const res=await importBrowserAccessToken('fake-valid-browser-cookie-credential-qualified',{lat:1,lon:1});
 assert.equal(res.connectionMode,'browser-access');assert.equal(res.refreshTokenStored,false);assert.equal(res.accessTokenStored,true);
 assert.deepEqual(Object.keys(JSON.parse(readFileSync(file))),['accessToken']);assert.equal(describeTokens().connectionMode,'browser-access');assert.equal(await getAccessToken(),'fake-valid-browser-cookie-credential-qualified');assert.equal(calls,2);
 await assert.rejects(refreshAccessToken(),/browser owns renewal/);assert.equal(calls,2);
 await assert.rejects(importBrowserAccessToken('fake-valid-browser-cookie-credential-qualified',{lat:NaN,lon:1}),/location/);assert.equal(calls,2);
 const ext=JSON.parse(readFileSync(new URL('../mcp/chrome-import/manifest.json',import.meta.url)));assert.deepEqual(ext.optional_host_permissions,['https://wolt.com/*','https://consumer-api.wolt.com/*']);assert(ext.content_security_policy.extension_pages.includes("connect-src 'none'"));assert(!ext.permissions.includes('cookies'));
 const {readWoltAccessHeader}=await import('../mcp/chrome-import/request-guard.js');const base={method:'GET',type:'xmlhttprequest',tabId:1,initiator:'https://wolt.com',url:'https://consumer-api.wolt.com/order-xp/web/v1/pages/baskets?lat=1&lon=2',requestHeaders:[{name:'Authorization',value:'Bearer fake-valid-browser-cookie-credential-qualified'},{name:'Cookie',value:'fake-unrelated'}]};assert.equal(readWoltAccessHeader(base),'fake-valid-browser-cookie-credential-qualified');assert.equal(readWoltAccessHeader({...base,method:'POST'}),null);assert.equal(readWoltAccessHeader({...base,url:'https://consumer-api.wolt.com/order-xp/v1/orders'}),null);assert.equal(readWoltAccessHeader({...base,initiator:'https://example.com'}),null);assert.equal(readWoltAccessHeader({...base,url:'https://consumer-api.wolt.com.evil.example/order-xp/web/v1/pages/baskets'}),null);assert.equal(readWoltAccessHeader({...base,requestHeaders:[{name:'Cookie',value:'fake-unrelated'}]}),null);
 console.log('browser access: rejected import preserves session, verified access only, zero refresh rotations, Wolt-only permission passed');
}finally{rmSync(dir,{recursive:true,force:true})}
