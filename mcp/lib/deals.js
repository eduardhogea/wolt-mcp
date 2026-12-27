import { woltFetch } from "./http.js";
import { searchItems, resolveCurrency } from "./wolt.js";
import { getVenue } from "./venue.js";
import { rankCandidates, matchesFoodFamily } from "./match.js";
import { priceFields } from "./quantity.js";
import { mapPool } from "./plan.js";

const validSlug=v=>typeof v==="string"&&/^[a-z0-9-]+$/i.test(v);
export const itemLink = c => validSlug(c.venueSlug)&&validSlug(c.citySlug)&&validSlug(c.country)&&/^[a-f0-9]{24}$/i.test(c.itemId)
  ? `https://wolt.com/en/${c.country.toLowerCase()}/${c.citySlug}/venue/${c.venueSlug}/itemid-${c.itemId}` : null;
export function dealCandidates(q,items,{minDiscountPercent=5,limit=12}={}) {
  // Offer only candidates with complete token recall and no known wrong-form
  // flag. They still require a human/model review before shopping.
  return rankCandidates(q,items,{topK:items.length,minScore:0.15}).filter(c=>
    c.recall===1&&!c.addedForm&&matchesFoodFamily(q,c.name)&&Number.isInteger(c.price)&&c.price>=0&&Number.isInteger(c.originalPrice)&&c.originalPrice>c.price&&
    (c.originalPrice-c.price)*100/c.originalPrice>=minDiscountPercent
  ).map(c=>({name:c.name,itemId:c.itemId,venueId:c.venueId,venueSlug:c.venueSlug,venueName:c.venueName,
    currency:c.currency,price:c.price,deliveryFeeHeadline:c.deliveryFee,...priceFields(c),url:itemLink(c),
    matchStatus:"candidate; verify product type and pack"}))
    .sort((a,b)=>b.discountPercent-a.discountPercent||b.savingMinor-a.savingMinor||a.price-b.price).slice(0,limit);
}
export async function searchDeals(queries,{lat,lon,minDiscountPercent=5,limit=12,lang="ro"}) {
  return mapPool(queries,3,async q=>{
    try {
      const items=await searchItems(q,{lat,lon,lang});
      return {query:q,candidateCount:items.length,deals:dealCandidates(q,items,{minDiscountPercent,limit})};
    } catch(e) {return {query:q,error:e.status?`Wolt HTTP ${e.status}`:"Could not check this query",deals:[]};}
  });
}
export function groceryOffers(feed) {
  const venues=new Map();
  for(const s of feed?.sections||[]) for(const e of s.items||[]){
    const v=e.venue;
    if(v?.product_line!=="grocery"||!validSlug(v.slug)||v.online!==true||v.delivers===false)continue;
    const offers=[...new Set((v.promotions||[]).map(p=>p.text).filter(x=>typeof x==="string"&&x.length<300))];
    venues.set(v.id,{venueId:v.id,slug:v.slug,name:v.name,currency:v.currency,deliveryFeeHeadline:v.delivery_price_int??null,
      deliveryFeeText:v.delivery_price??null,estimate:v.estimate_range??null,offers,
      url:null});
  }
  return [...venues.values()].sort((a,b)=>b.offers.length-a.offers.length||(a.deliveryFeeHeadline??Infinity)-(b.deliveryFeeHeadline??Infinity));
}
export async function nearbyOffers({lat,lon,limit=12,lang="ro"}) {
  const r=await woltFetch(`https://consumer-api.wolt.com/v1/pages/front?lat=${lat}&lon=${lon}`,{auth:false,lang});
  if(!r.ok)throw new Error(`Wolt feed returned HTTP ${r.status}`);
  const stores=groceryOffers(r.json);
  return {scannedStores:stores.length,stores:await mapPool(stores.slice(0,limit),4,async v=>{
    try{const venue=await getVenue(v.slug,{fresh:true});return {...v,minimumOrderMinor:venue.minimumOrder??null,currency:resolveCurrency({venue}),url:venue.shareUrl??v.url};}
    catch{return {...v,minimumOrderMinor:null};}
  }),note:"Displayed offers and delivery estimates are not final checkout totals. Verify fee, eligibility, minimum order, expiry and stacking."};
}
