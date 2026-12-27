import { quantityEstimate,quantityTarget,packageSize } from './quantity.js';
import { parseIngredientLine } from './recipe.js';
import { evidence } from './price-history.js';
const money=x=>Number.isSafeInteger(x)&&x>=0;
const key=(c)=>`${c.venueSlug}:${c.itemId}`;
// Exact, reviewed candidate only. No weighted checkout pricing until the
// merchant confirms actual gram-based totals, and no unknown deposit/option.
function eligible(c,{requireStock=false}={}){
  return !c.isWeighted&&!c.priceExcludesDeposit&&!c.requiredOptions&&money(c.price)&&c.price>0&&c.availableQuantity!==0&&!c.disabled&&(!requireStock||Number.isFinite(c.availableQuantity));
}
function limit(c){return Math.min(100,Number.isFinite(c.availableQuantity)?Math.floor(c.availableQuantity):100,Number.isFinite(c.maxQuantity)?Math.floor(c.maxQuantity):100)}
function lineChoice(line,c,count,pack,unit,excess,discount){
  return {ingredient:line,itemId:c.itemId,venueSlug:c.venueSlug,name:c.name,priceMinor:c.price,count,subtotalMinor:count*c.price,packSize:pack??null,unit,excess,
    stockConfirmed:Number.isFinite(c.availableQuantity),advertisedSavingMinor:(discount.advertisedSavingMinor||0)*count,observedSavingMinor:(discount.observedSavingMinor||0)*count,discount};
}
export function makeChoice(line,c,discount=evidence(c),options={}){
  if(!eligible(c,options))return null;
  let q=quantityEstimate(line,c);
  // Explicit buying unit, for a bunch or a packet when the source has no net
  // amount: do not infer grams or number of individual pieces.
  const spec=parseIngredientLine(line);
  if(q.status!=='estimated'&&spec.quantity===1&&/^(pachet|pack|package)$/i.test(spec.unit||''))q={status:'estimated',count:1,subtotalMinor:c.price,excess:0,unit:'sale-pack'};
  if(q.status!=='estimated'||!Number.isInteger(q.count)||q.count<1||q.count>limit(c)||!money(q.subtotalMinor))return null;
  return lineChoice(line,c,q.count,q.packSize,q.unit,q.excess,discount);
}
// If stock cannot cover an ingredient alone, expose the matching pack for
// explicit review. A partial candidate is not a complete ingredient choice.
export function reviewChoice(line,c,discount=evidence(c)){
  const complete=makeChoice(line,c,discount);if(complete)return {...complete,completeQuantity:true};
  const target=quantityTarget(line),pack=packageSize(c);
  if(!eligible(c)||!target||!pack||pack.unit!==target.unit||pack.amount>=target.amount||limit(c)<1)return null;
  return {...lineChoice(line,c,1,pack.amount,pack.unit,0,discount),completeQuantity:false,maxAvailablePacks:limit(c)};
}
// Two approved SKUs of the same ingredient can form a cheaper complete
// quantity, including when neither SKU has enough stock alone. Do not mix
// venues within a line or add more packs than needed for the recipe.
export function makeMixedChoices(line,candidates,discounts=new Map()){
  const target=quantityTarget(line);if(!target||target.unit==='piece'&&target.amount===1)return [];
  const eligiblePacks=candidates.filter(c=>eligible(c)).map(c=>({c,p:packageSize(c)})).filter(({p})=>p&&p.unit===target.unit&&p.amount<target.amount);
  const out=[];
  for(let i=0;i<eligiblePacks.length;i++)for(let j=i+1;j<eligiblePacks.length;j++){
    const {c:a,p:pa}=eligiblePacks[i],{c:b,p:pb}=eligiblePacks[j];if(a.venueSlug!==b.venueSlug||a.itemId===b.itemId)continue;
    for(let ac=1;ac<=Math.min(limit(a),Math.ceil(target.amount/pa.amount)-1);ac++){
      const bc=Math.ceil((target.amount-ac*pa.amount)/pb.amount);if(bc<1||bc>limit(b))continue;
      const total=ac*pa.amount+bc*pb.amount,excess=total-target.amount;
      // Each purchased pack must contribute to satisfying the target.
      if(total-pa.amount>=target.amount||total-pb.amount>=target.amount)continue;
      const left=lineChoice(line,a,ac,pa.amount,pa.unit,0,discounts.get(key(a))||evidence(a));
      const right=lineChoice(line,b,bc,pb.amount,pb.unit,excess,discounts.get(key(b))||evidence(b));
      out.push({ingredient:line,venueSlug:a.venueSlug,itemId:`${a.itemId}+${b.itemId}`,count:ac+bc,subtotalMinor:left.subtotalMinor+right.subtotalMinor,advertisedSavingMinor:left.advertisedSavingMinor+right.advertisedSavingMinor,observedSavingMinor:left.observedSavingMinor+right.observedSavingMinor,stockConfirmed:left.stockConfirmed&&right.stockConfirmed,items:[left,right]});
    }
  }return out;
}
const cmp=(a,b)=>a.subtotal-b.subtotal||b.observed-a.observed||b.advertised-a.advertised||a.uncertain-b.uncertain||a.packages-b.packages;
const initial={subtotal:0,observed:0,advertised:0,uncertain:0,packages:0,totals:[0,0],items:[]};
function searchPair(choices,stores,{maxStates}){
  const mins=stores.map(s=>s.minimumOrderMinor);
  const possible=choices.map(r=>r.filter(c=>stores.some(s=>s.slug===c.venueSlug)));
  if(possible.some(r=>!r.length))return {plan:null,limited:false};
  let states=new Map([['0:0',initial]]),transitions=0;
  for(const row of possible){const next=new Map();
    for(const s of states.values())for(const c of row){if(++transitions>1500000)return {plan:null,limited:true};const idx=stores.findIndex(v=>v.slug===c.venueSlug);const totals=[...s.totals];totals[idx]+=c.subtotalMinor;
      // Saturate at each minimum. Once reached, further amount in that store
      // cannot affect feasibility. Lower total dominates for the same key.
      const k=`${Math.min(totals[0],mins[0])}:${Math.min(totals[1],mins[1]??0)}:${totals[0]>0?1:0}:${totals[1]>0?1:0}`;
      const n={subtotal:s.subtotal+c.subtotalMinor,observed:s.observed+c.observedSavingMinor,advertised:s.advertised+c.advertisedSavingMinor,uncertain:s.uncertain+(c.stockConfirmed?0:1),packages:s.packages+c.count,totals,items:[...s.items,...(c.items||[c])]};
      const old=next.get(k);if(!old||cmp(n,old)<0)next.set(k,n);
      if(next.size>maxStates)return {plan:null,limited:true};
    }states=next;
  }
  const valid=[...states.values()].filter(s=>stores.every((v,i)=>s.totals[i]>=v.minimumOrderMinor&&s.totals[i]>0));
  if(!valid.length)return {plan:null,limited:false};
  const best=valid.sort(cmp)[0];
  const groups=stores.map((v,i)=>({venueSlug:v.slug,venueId:v.venueId,venueName:v.name,minimumOrderMinor:v.minimumOrderMinor,subtotalMinor:best.totals[i],deliveryHeadlineMinor:v.deliveryFeeHeadline??null,feeEstimateMinor:v.feeEstimateMinor??null,
    items:best.items.filter(c=>c.venueSlug===v.slug)}));
  const knownFees=groups.every(g=>money(g.feeEstimateMinor));
  // Fee estimate means total extra charge (delivery, bags, service) for a
  // basket; explicit estimates only. No guessed free delivery or fees.
  const fee=knownFees?groups.reduce((s,g)=>s+g.feeEstimateMinor,0):null;
  return {plan:{storeCount:groups.length,subtotalMinor:best.subtotal,estimatedFeesMinor:fee,estimatedTotalMinor:knownFees?best.subtotal+fee:null,advertisedSavingMinor:best.advertised,observedSavingMinor:best.observed,unconfirmedStockLines:best.uncertain,groups},limited:false};
}
export function optimizeChoices(choices,stores,{maxStores=2,maxStates=60000}={}){
  const ids=new Map();for(let i=0;i<choices.length;i++)for(const c of choices[i])for(const line of c.items||[c]){const k=key(line);if(ids.has(k)&&ids.get(k)!==i)throw new Error('Same SKU assigned to multiple ingredient lines; consolidate quantities first.');ids.set(k,i)}
  if(choices.some(r=>!r.length))return {status:'missing_candidates',missingIndices:choices.flatMap((r,i)=>r.length?[]:[i]),plans:[]};
  const valid=stores.filter(s=>money(s.minimumOrderMinor));
  const groups=valid.map(v=>[v]);if(maxStores===2)for(let i=0;i<valid.length;i++)for(let j=i+1;j<valid.length;j++)groups.push([valid[i],valid[j]]);
  const plans=[];let limited=0;
  for(const group of groups){const p=searchPair(choices,group,{maxStates});if(p.limited)limited++;else if(p.plan)plans.push(p.plan)}
  const completeFees=plans.every(p=>p.estimatedTotalMinor!==null);
  // Compare all results on the same basis. Don't favor a plan just because its
  // fees are absent. When fees aren't comparable, rank subtotal only.
  plans.sort((a,b)=>(completeFees?a.estimatedTotalMinor-b.estimatedTotalMinor:a.subtotalMinor-b.subtotalMinor)||b.observedSavingMinor-a.observedSavingMinor||b.advertisedSavingMinor-a.advertisedSavingMinor||a.storeCount-b.storeCount);
  return {status:plans.length?'ok':limited?'state_limit':'no_feasible_basket',rankingBasis:completeFees?'estimated_total':'item_subtotal_only',optimalWithinReviewedCandidates:limited===0,limitedStoreCombinations:limited,unknownMinimumStores:stores.filter(s=>!money(s.minimumOrderMinor)).map(s=>s.slug),plans:plans.slice(0,5)};
}
