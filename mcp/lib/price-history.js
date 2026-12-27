// Public catalog price observations only. No account, address, order or token data.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const DAY=86400000, MAX_KEYS=2000, MAX_DAYS=90;
const key=(slug,id)=>`${slug}:${id}`;
const price=v=>Number.isSafeInteger(v)&&v>=0;
const validKey=/^[a-z0-9-]+:[a-f0-9]{24}$/i;
const dateOf=t=>new Date(t).toISOString().slice(0,10);
const median=a=>{const x=[...a].sort((a,b)=>a-b);return Math.round((x[Math.floor((x.length-1)/2)]+x[Math.floor(x.length/2)])/2)};
export function evidence(item,prior=[],now=Date.now()){
  const current=item.price;
  const original=price(item.originalPrice)&&item.originalPrice>current?item.originalPrice:null;
  const byDay=new Map();
  for(const p of prior){if(typeof p.day==='string'&&price(p.price)&&p.day<dateOf(now)&&Date.parse(p.day)>=now-MAX_DAYS*DAY)byDay.set(p.day,p.price)}
  const days=[...byDay.keys()].sort();
  // Avoid calling a repeated same-day read a historical baseline. Use the median
  // of actual prior daily observations, not the seller's highest reference price.
  const baseline=days.length>=3&&Date.parse(days.at(-1))-Date.parse(days[0])>=7*DAY?median([...byDay.values()]):null;
  const observedSaving=baseline!==null&&price(current)?Math.max(0,baseline-current):0;
  const postedSaving=original!==null?original-current:0;
  return {status:original!==null?(baseline!==null&&baseline>=original?'historically_supported':'advertised_only'):(observedSaving>0?'observed_below_typical':'no_advertised_discount'),
    advertisedOriginalMinor:original,advertisedSavingMinor:postedSaving,observedTypicalMinor:baseline,observedSavingMinor:observedSaving,observationDays:days.length};
}
export function recordObservations(items,{dir=process.env.WOLT_STATE_DIR||join(homedir(),'.wolt-mcp'),now=Date.now(),persist=true}={}){
  const file=join(dir,'public-price-history.json'); let records={};
  if(persist){try{const raw=JSON.parse(readFileSync(file,'utf8'));if(raw&&typeof raw==='object'&&!Array.isArray(raw))records=raw}catch{}}
  const results=new Map();const today=dateOf(now);
  for(const item of items){const k=key(item.venueSlug,item.itemId);if(!validKey.test(k)||!price(item.price))continue;
    const prior=Array.isArray(records[k])?records[k].filter(p=>p&&typeof p.day==='string'&&Date.parse(p.day)>=now-MAX_DAYS*DAY&&price(p.price)):[];
    results.set(k,evidence(item,prior,now));
    if(persist)records[k]=[...prior.filter(p=>p.day!==today),{day:today,price:item.price}].slice(-MAX_DAYS);
  }
  if(persist){try{
    const kept=Object.entries(records).filter(([k,rows])=>validKey.test(k)&&Array.isArray(rows)&&rows.length)
      .sort((a,b)=>String(b[1].at(-1)?.day).localeCompare(String(a[1].at(-1)?.day))).slice(0,MAX_KEYS);
    mkdirSync(dir,{recursive:true,mode:0o700});const tmp=file+'.tmp';writeFileSync(tmp,JSON.stringify(Object.fromEntries(kept)),{mode:0o600});renameSync(tmp,file);
  }catch{/* Historical evidence remains optional; never block current item prices. */}}
  return results;
}
