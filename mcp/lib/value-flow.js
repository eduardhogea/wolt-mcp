import { getVenue,getCatalogItemsById,searchVenueItems } from './venue.js';
import { rankCandidates,matchesFoodFamily } from './match.js';
import { parseIngredientLine } from './recipe.js';
import { mapPool } from './plan.js';
import { langOf } from './lang.js';
import { resolveCurrency } from './wolt.js';
import { woltFetch } from './http.js';
import { groceryOffers } from './deals.js';
import { recordObservations,evidence } from './price-history.js';
import { makeChoice,reviewChoice,makeMixedChoices,optimizeChoices } from './value-optimizer.js';
import {stockUpProposal} from './stockup.js';
const key=(slug,id)=>`${slug}:${id}`;
const validSlug=/^[a-z0-9-]+$/i;
const validId=/^[a-f0-9]{24}$/i;
async function storesFor(venues,loc){
  if(new Set(venues.map(v=>v.slug)).size!==venues.length)throw new Error('Duplicate venue slug');
  if(venues.some(v=>!validSlug.test(v.slug)))throw new Error('Invalid venue slug');
  const r=await woltFetch(`https://consumer-api.wolt.com/v1/pages/front?lat=${loc.lat}&lon=${loc.lon}`,{auth:false,lang:'ro'}).catch(()=>null);
  const feed=new Map((r?.ok?groceryOffers(r.json):[]).map(v=>[v.slug,v]));
  const stores=await mapPool(venues,3,async v=>{const x=await getVenue(v.slug,{fresh:true});
    if(x.productLine!=='grocery'||!validId.test(x.venueId))throw new Error(`Not a verified grocery venue: ${v.slug}`);
    const headline=feed.get(v.slug)?.deliveryFeeHeadline??null;
    return {slug:v.slug,name:x.name,venueId:x.venueId,currency:resolveCurrency({venue:x}),minimumOrderMinor:x.minimumOrder??null,deliveryFeeHeadline:headline,deliveryAvailableFromFeed:feed.has(v.slug),feeEstimateMinor:v.fee_estimate_minor??null};
  });
  if(stores.some(s=>!s.currency)||new Set(stores.map(s=>s.currency)).size!==1)throw new Error('Venue currencies must match');
  return stores;
}
function annotate(items){return recordObservations(items,{persist:process.env.WOLT_SHOPPING_ONLY==='1'});}
// Discovery is deliberately separate from optimization. Text similarity cannot
// establish ingredient equivalence (e.g. butter vs butter-flavored biscuits).
export async function discoverValueCandidates({ingredients,venues,loc}){
  const stores=await storesFor(venues,loc);
  const jobs=ingredients.flatMap((line,index)=>stores.map(s=>({line,index,s})));
  const rows=await mapPool(jobs,3,async ({line,index,s})=>{
    const name=parseIngredientLine(line).name;
    try{
      const hits=await searchVenueItems(s.slug,name,{lang:langOf(name)});
      const ranked=rankCandidates(name,hits,{topK:hits.length,minScore:0.15}).filter(c=>matchesFoodFamily(name,c.name));
      const typed=ranked.map(c=>({...c,venueSlug:s.slug}));
      const choices=typed.map(c=>({candidate:c,choice:reviewChoice(line,c,evidence(c))})).filter(x=>x.choice);
      // Candidate names/IDs are explicitly for review, not a match guarantee.
      const picked=choices.filter(x=>x.candidate.recall===1&&!x.candidate.addedForm).sort((a,b)=>Number(b.choice.completeQuantity)-Number(a.choice.completeQuantity)||a.choice.subtotalMinor-b.choice.subtotalMinor||b.choice.advertisedSavingMinor-a.choice.advertisedSavingMinor);
      const alternate=choices.filter(x=>!picked.some(p=>p.candidate.itemId===x.candidate.itemId));
      const value=[...picked].sort((a,b)=>(a.choice.packSize?a.choice.priceMinor/a.choice.packSize:Infinity)-(b.choice.packSize?b.choice.priceMinor/b.choice.packSize:Infinity));
      const featured=[...picked].filter(x=>x.choice.advertisedSavingMinor>0).sort((a,b)=>b.choice.advertisedSavingMinor-a.choice.advertisedSavingMinor);
      const partial=picked.filter(x=>!x.choice.completeQuantity);
      const relevant=[...picked.slice(0,6),...value.slice(0,2),...featured.slice(0,2),...partial.slice(0,2),...alternate.slice(0,2)].filter((x,i,arr)=>arr.findIndex(y=>y.candidate.itemId===x.candidate.itemId)===i);
      return {line,index,venueSlug:s.slug,options:relevant,error:null};
    }catch(e){return {line,index,venueSlug:s.slug,options:[],error:e.status?`Wolt HTTP ${e.status}`:'Catalog query failed'};}
  });
  const observations=annotate(rows.flatMap(r=>r.options.map(c=>c.candidate)));
  return {currency:stores[0].currency,stores,ingredients:ingredients.map((line,index)=>({line,venues:rows.filter(r=>r.index===index).map(r=>({venueSlug:r.venueSlug,error:r.error,candidates:r.options.map(x=>reviewChoice(line,x.candidate,observations.get(key(r.venueSlug,x.candidate.itemId)))).filter(Boolean)}))})),
    note:'Every candidate requires semantic review. Pass only equivalent, approved candidate ids to optimize_value_cart. Weighted, unknown quantity/price, required options and unknown deposits are excluded. Catalog discounts are seller-advertised until enough prior daily prices support them.'};
}
export async function optimizeValueCart({ingredients,venues,loc,maxStores=2,stockUpPolicy={}}){
  const stores=await storesFor(venues,loc);
  const requested=new Map(stores.map(s=>[s.slug,new Set()]));
  for(const row of ingredients)for(const c of row.candidates){if(!requested.has(c.venue_slug)||!validId.test(c.item_id))throw new Error('Candidate must identify an exact item within a requested venue');requested.get(c.venue_slug).add(c.item_id)}
  const data=await mapPool(stores,3,async s=>{
    try{return {slug:s.slug,items:(await getCatalogItemsById(s.slug,[...requested.get(s.slug)])).map(c=>({...c,venueSlug:s.slug})),error:null}}
    catch(e){return {slug:s.slug,items:[],error:'Fresh catalog validation failed'};}
  });
  const all=data.flatMap(d=>d.items),index=new Map(all.map(c=>[key(c.venueSlug,c.itemId),c])),observations=annotate(all);
  const excluded=[];
  const choices=ingredients.map(row=>{
    const options=[];const mixedCandidates=[];const used=new Set();
    for(const c of row.candidates){const k=key(c.venue_slug,c.item_id);if(used.has(k))continue;used.add(k);
      const live=index.get(k);const choice=live?makeChoice(row.line,live,observations.get(k)):null;
      if(live)mixedCandidates.push(live);
      if(choice)options.push(choice);else excluded.push({line:row.line,venueSlug:c.venue_slug,itemId:c.item_id,reason:live?'Not eligible as a single-SKU option (quantity, weight, stock, price, deposit or required options); may be usable in a complete mixed-pack option':'Not currently returned by live catalog'});
    }return [...options,...makeMixedChoices(row.line,mixedCandidates,observations)];
  });
  const result=optimizeChoices(choices,stores,{maxStores});
  const stockUp=stockUpProposal(result.plans?.[0],ingredients,choices,stockUpPolicy);
  return {...result,strictPlan:result.plans?.[0]??null,stockUpPlan:stockUp,currency:stores[0].currency,stores,excluded,catalogErrors:data.filter(d=>d.error).map(d=>({venueSlug:d.slug,error:d.error})),
    // A failed catalog makes the candidate set incomplete even if DP finished.
    optimalWithinReviewedCandidates:result.optimalWithinReviewedCandidates===true&&!data.some(d=>d.error),
    missingIngredients:result.missingIndices?.map(i=>ingredients[i].line)??[],
    notes:['Read-only. No basket was modified. Current prices are revalidated by exact SKU. Verify semantic matches before cart write.','Fee estimates are supplied by the caller; actual delivery, bag, service and promotions are finalized by checkout. Delivery availability from feed is informational; verify store eligibility.','Advertised savings compare the same SKU against its published original price. Observed savings require at least three prior daily prices spanning seven days. No unnecessary extras are bought to reach a minimum.','Up to two reviewed SKUs per ingredient within the same venue may combine to cover the required quantity. Uncertain weighted checkout totals are excluded. Show the strict and optional stock-up choices before updating any basket; never automatically choose the stock-up variant.']};
}
