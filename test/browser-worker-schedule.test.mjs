import assert from 'node:assert/strict';
const noop = {addListener(){}};
let now=Date.now(), reloaded=[], created=0, alarms=new Map();
const state={enabled:true,keepTab:true,managedTabId:12,lastReload:0,lastSync:now-12*60000};
let tab={id:12,active:false,url:'https://wolt.com/ro/rou/timisoara'};
globalThis.chrome={
  storage:{local:{get:async()=>({...state}),set:async x=>Object.assign(state,x)}},
  permissions:{contains:async()=>true,onRemoved:noop},
  webRequest:{onSendHeaders:noop},
  runtime:{onStartup:noop,onInstalled:noop,onMessage:noop},
  tabs:{onRemoved:noop,get:async id=>{if(id===tab.id)return tab;throw Error('missing');},create:async()=>{created++;return {id:13}},reload:async id=>reloaded.push(id)},
  alarms:{get:async key=>alarms.get(key),create:async (key,cfg)=>alarms.set(key,cfg),onAlarm:noop}
};
const {check}=await import('../mcp/chrome-import/background.js');
await check();
assert.deepEqual(reloaded,[12]);
assert.equal(alarms.get('wolt-session-check').periodInMinutes,5);
await check();assert.deepEqual(reloaded,[12],'automatic reload rate limited');
tab.active=true;state.lastReload=0;
await check();assert.deepEqual(reloaded,[12],'active tab never auto reloaded');
await check(true);assert.deepEqual(reloaded,[12,12],'explicit owner check reloads own safe active landing tab');
tab.url='https://wolt.com/en/rou/timisoara/checkout';
await check(true);assert.deepEqual(reloaded,[12,12],'checkout never reloaded');
tab.url='https://example.com';await check(true);assert.deepEqual(reloaded,[12,12],'arbitrary page never reloaded');
state.managedClosed=true;state.managedTabId=null;
await check(true);assert.equal(created,0,'closed dedicated tab stays closed');
state.lastSync=Date.now();assert.equal(await check(),true,'fresh verified session does not reload');
console.log('browser schedule: bounded, explicit own-tab reload, active/checkout/third-party protected, closed stays closed');
