// A separate optional pantry-stock proposal, never an automatic cart mutation.
import { quantityTarget } from './quantity.js';
const money=x=>Number.isSafeInteger(x)&&x>=0;
const itemList=choice=>choice?.items||[choice];
function metrics(items){
  if(!items?.length||items.some(x=>!x.packSize||!['g','ml','piece'].includes(x.unit)||x.unit!==items[0].unit||!Number.isInteger(x.count)))return null;
  const amount=items.reduce((s,x)=>s+x.packSize*x.count,0),price=items.reduce((s,x)=>s+x.subtotalMinor,0);
  return amount>0&&money(price)?{unit:items[0].unit,amount,price,unitPrice:price/amount}:null;
}
const unitDisplay=(price,unit)=>Math.round(price*(unit==='piece'?1:1000));
function upgrade(line,base,choice,policy){
  const current=metrics(base),next=metrics(itemList(choice)),target=quantityTarget(line);
  if(!current||!next||!target||current.unit!==next.unit||next.unit!==target.unit||next.amount<=current.amount||next.amount>target.amount*policy.maxQuantityMultiple||current.unitPrice<=0)return null;
  const percent=(1-next.unitPrice/current.unitPrice)*100;
  if(percent+1e-8<policy.minUnitSavingPercent)return null;
  const delta=next.price-current.price;
  return {ingredient:line,venueSlug:base[0].venueSlug,items:itemList(choice),originalItems:base,unit:current.unit,strictQuantity:current.amount,stockUpQuantity:next.amount,extraQuantity:next.amount-current.amount,
    strictUnitPriceMinor:unitDisplay(current.unitPrice,current.unit),stockUpUnitPriceMinor:unitDisplay(next.unitPrice,next.unit),unitSavingPercent:Math.round(percent*10)/10,additionalSpendMinor:delta,
    valueAtStrictUnitPriceMinor:Math.max(0,Math.floor(current.unitPrice*next.amount-next.price+1e-8))};
}
export function stockUpProposal(strict,ingredients,choices,{maxExtraSpendMinor=2000,minUnitSavingPercent=15,maxQuantityMultiple=5,maxStates=30000}={}){
  const policy={maxExtraSpendMinor,minUnitSavingPercent,maxQuantityMultiple};
  const none=(status,extra={})=>({status,policy,...extra});
  if(!strict||!money(maxExtraSpendMinor)||minUnitSavingPercent<=0||minUnitSavingPercent>100||maxQuantityMultiple<1)return none('unavailable');
  if(new Set(ingredients.map(r=>r.line)).size!==ingredients.length)return none('consolidate_duplicate_lines');
  const venues=strict.groups.map(g=>g.venueSlug),strictRows=strict.groups.flatMap(g=>g.items),eligible=[];
  for(let i=0;i<ingredients.length;i++){
    const row=ingredients[i];if(!row.stock_up_eligible)continue;
    const base=strictRows.filter(x=>x.ingredient===row.line);if(!base.length)continue;
    // Keep the same stores and sourcing assignments, so additional deliveries
    // and threshold fees are not introduced by a pantry upgrade.
    const options=choices[i].filter(c=>c.venueSlug===base[0].venueSlug).map(c=>upgrade(row.line,base,c,policy)).filter(Boolean);
    if(options.length)eligible.push(options);
  }
  if(!eligible.length)return none('no_qualifying_upgrade');
  let states=new Map([['0:0',{deltas:[0,0],value:0,upgrades:[]}]]),transitions=0;
  for(const row of eligible){const next=new Map(states);
    for(const state of states.values())for(const opt of row){if(++transitions>250000)return none('search_limit');
      const idx=venues.indexOf(opt.venueSlug),deltas=[...state.deltas];deltas[idx]+=opt.additionalSpendMinor;
      const key=deltas.join(':'),s={deltas,value:state.value+opt.valueAtStrictUnitPriceMinor,upgrades:[...state.upgrades,opt]};
      const prev=next.get(key);if(!prev||s.value>prev.value||(s.value===prev.value&&s.upgrades.length<prev.upgrades.length))next.set(key,s);
      if(next.size>maxStates)return none('search_limit');
    }states=next;
  }
  const feasible=[...states.values()].filter(s=>s.upgrades.length&&s.deltas.reduce((a,b)=>a+b,0)<=maxExtraSpendMinor&&strict.groups.every((g,i)=>g.subtotalMinor+s.deltas[i]>=g.minimumOrderMinor));
  if(!feasible.length)return none('no_upgrade_within_budget');
  const best=feasible.sort((a,b)=>b.value-a.value||a.deltas.reduce((s,x)=>s+x,0)-b.deltas.reduce((s,x)=>s+x,0)||a.upgrades.length-b.upgrades.length)[0];
  const delta=best.deltas.reduce((s,x)=>s+x,0);
  const upgrades=best.upgrades.map(({originalItems,...x})=>x);
  return {status:'ok',policy,requiresUserChoice:true,additionalSpendMinor:delta,stockUpSubtotalMinor:strict.subtotalMinor+delta,stockUpEstimatedTotalMinor:strict.estimatedTotalMinor===null?null:strict.estimatedTotalMinor+delta,
    valueAtStrictUnitPriceMinor:best.value,upgrades,groups:strict.groups.map((g,i)=>({...g,subtotalMinor:g.subtotalMinor+best.deltas[i],items:[...g.items.filter(x=>!upgrades.some(u=>u.ingredient===x.ingredient)),...upgrades.filter(u=>u.venueSlug===g.venueSlug).flatMap(u=>u.items)]})),
    note:'Optional stock-up proposal; compare unit prices and extra cash required. The unit-price advantage is not cash saved today and assumes you will consume the surplus. Check shelf life/storage. Fees may change, and no basket is modified until you choose.'};
}
