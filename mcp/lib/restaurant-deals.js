// Public restaurant discovery: exact item prices and conditional venue banners
// stay separate. No account reads, basket writes, or promotions applied here.
import { join } from 'node:path';
import { homedir } from 'node:os';
import { woltFetch } from './http.js';
import { searchItems, resolveCurrency } from './wolt.js';
import { getVenue } from './venue.js';
import { mapPool } from './plan.js';
import { recordObservations } from './price-history.js';
import { itemLink } from './deals.js';

const slugOk = s => typeof s === 'string' && /^[a-z0-9-]+$/i.test(s);
const money = x => Number.isSafeInteger(x) && x >= 0;
const clean = x => typeof x === 'string' ? x.trim().slice(0, 300) : '';
const pct = (old, now) => Math.round((old-now)*1000/old)/10;
const exactDiscount = i => money(i.price) && money(i.original_price) && i.original_price > i.price;
const ASSORTMENT = 'https://consumer-api.wolt.com/consumer-api/consumer-assortment/v1/venues/slug/';
function isDeliveryBanner(text) { return /livrare|delivery fee|delivery charge/i.test(text) && !/articole|items|mâncare|food/i.test(text); }
export function restaurantOffers(feed) {
  const venues = new Map();
  for (const section of feed?.sections || []) for (const entry of section.items || []) {
    const v = entry.venue;
    if(v?.product_line !== 'restaurant' || !slugOk(v.slug) || v.online !== true || v.delivers === false) continue;
    const offers = [...new Set((v.promotions || []).map(p=>clean(p.text)).filter(Boolean))];
    const foodPromotions=offers.filter(x=>!isDeliveryBanner(x));
    const deliveryPromotions=offers.filter(isDeliveryBanner);
    // Banner percentages are only used to shortlist venues, never item price arithmetic.
    const advertisedBestPercent=Math.max(0,...foodPromotions.flatMap(t=>[...t.matchAll(/\b(\d{1,2})\s*%/g)].map(m=>Number(m[1]))));
    const prev=venues.get(v.slug);
    venues.set(v.slug,{venueId:v.id,slug:v.slug,name:v.name,currency:v.currency??null,citySlug:v.city_slug??null,country:v.country??null,
      rating:v.rating?.rating??null,deliveryFeeHeadlineMinor:money(v.delivery_price_int)?v.delivery_price_int:null,
      deliveryFeeText:clean(v.delivery_price)||null,deliveryEstimateRange:v.estimate_range??null,
      foodPromotions:[...new Set([...(prev?.foodPromotions||[]),...foodPromotions])],deliveryPromotions:[...new Set([...(prev?.deliveryPromotions||[]),...deliveryPromotions])],
      advertisedBestPercent:Math.max(prev?.advertisedBestPercent||0,advertisedBestPercent),currentlyOnline:true});
  }
  return [...venues.values()].sort((a,b)=>b.advertisedBestPercent-a.advertisedBestPercent||b.foodPromotions.length-a.foodPromotions.length||(a.deliveryFeeHeadlineMinor??Infinity)-(b.deliveryFeeHeadlineMinor??Infinity));
}
async function fetchRestaurantFeed({lat,lon,lang='ro'}) {
  const r=await woltFetch(`https://consumer-api.wolt.com/v1/pages/front?lat=${lat}&lon=${lon}`,{auth:false,lang});
  if(!r.ok) throw new Error(`Restaurant feed HTTP ${r.status}`);
  return restaurantOffers(r.json);
}
export async function nearbyRestaurantOffers({lat,lon,limit=15,lang='ro',includeDeliveryOnly=false}={}) {
  const feed=await fetchRestaurantFeed({lat,lon,lang});
  const featured=feed.filter(v=>v.foodPromotions.length||(includeDeliveryOnly&&v.deliveryPromotions.length));
  const restaurants=await mapPool(featured.slice(0,limit),3,async v=>{
    try{const venue=await getVenue(v.slug,{fresh:true});return {...v,currency:resolveCurrency({venue}),minimumOrderMinor:venue.minimumOrder??null,url:venue.shareUrl??null};}
    catch{return {...v,minimumOrderMinor:null,url:null};}
  });
  return {scannedRestaurants:feed.length,restaurants,notice:'Promotions are advertised venue headlines only. Selected items, membership (W+), minimum spend, expiry and stacking may apply. No item-level discount or delivery total is inferred. Check actual checkout.'};
}

// A safe lower bound for simple required single-choice groups. Refuse to
// manufacture a total for conditional/repeated/free-selection groups or unknown prices.
export function restaurantRequiredExtras(item,defs) {
  const map=new Map((defs||[]).map(d=>[d.id,d]));
  const required=[];let total=0,unknown=false;
  for(const binding of item.options||[]){
    const conf=binding.multi_choice_config, min=conf?.total_range?.min;
    if(min===0)continue;
    const group={name:clean(binding.name)||clean(map.get(binding.option_id)?.name)||'Required option',minimumSelections:min??null,minimumExtraMinor:null,cheapestOption:null};
    if(!Number.isInteger(min)||min!==1||(binding.prerequisite_values||[]).length||conf.free_selections>0){required.push(group);unknown=true;continue;}
    const candidates=(map.get(binding.option_id)?.values||[]).filter(v=>!v.disabled_info&&v.is_available!==false&&!v.deposit);
    if(!candidates.length||candidates.some(v=>!money(v.price))){required.push(group);unknown=true;continue;}
    const best=candidates.sort((a,b)=>a.price-b.price)[0];
    group.minimumExtraMinor=best.price;group.cheapestOption=clean(best.name);required.push(group);total+=best.price;
  }
  if(item.deposit) unknown=true;
  return {requiredOptions:required,minimumRequiredExtrasMinor:unknown?null:total,knownExtrasLowerBoundMinor:total,requiredPricingKnown:!unknown};
}
function availableMenuItem(i){return i&&/^[a-f0-9]{24}$/i.test(i.id||'')&&!i.disabled_info&&i.is_available!==false&&i.purchasable_balance!==0&&(!i.allowed_delivery_methods||i.allowed_delivery_methods.includes('homedelivery'))&&!i.is_cutlery&&!i.alcohol_permille&&money(i.price)&&i.price>0;}
export function exactRestaurantDeal({item,optionDefs,venue,feed,listing,queries=[],minDiscountPercent=20,includeMembershipOnly=false}){
  if(!availableMenuItem(item)||!exactDiscount(item)||(!includeMembershipOnly&&item.is_wolt_plus_only))return null;
  const extras=restaurantRequiredExtras(item,optionDefs);
  const required=extras.minimumRequiredExtrasMinor;
  const priceWithRequiredOptionsMinor=required===null?null:item.price+required;
  const referenceWithSameRequiredOptionsMinor=required===null?null:item.original_price+required;
  const baseDiscountPercent=pct(item.original_price,item.price);
  const effectiveDiscountPercent=required===null?null:pct(referenceWithSameRequiredOptionsMinor,priceWithRequiredOptionsMinor);
  if((effectiveDiscountPercent??baseDiscountPercent)<minDiscountPercent)return null;
  const min=money(venue.minimumOrder)?venue.minimumOrder:null;
  const deliveryFeeHeadlineMinor=money(feed?.deliveryFeeHeadlineMinor)?feed.deliveryFeeHeadlineMinor:money(listing?.deliveryFee)?listing.deliveryFee:null;
  const currency=resolveCurrency({venue})??listing?.currency??null;
  const meetsMinimumUsingBase=min===null?null:item.price>=min;
  const meetsMinimumIncludingRequired=min===null||priceWithRequiredOptionsMinor===null?null:priceWithRequiredOptionsMinor>=min;
  const sharePlace=typeof venue.shareUrl==='string'?venue.shareUrl.match(/^https:\/\/wolt\.com\/[a-z]{2}\/([a-z]{3})\/([a-z0-9-]+)\/(?:restaurant|venue)\//i):null;
  const url=itemLink({venueSlug:venue.slug,citySlug:listing?.citySlug??feed?.citySlug??sharePlace?.[2],country:listing?.country??feed?.country??sharePlace?.[1]??venue.country,itemId:item.id})??venue.shareUrl??null;
  return {itemId:item.id,name:clean(item.name),description:clean(item.description)||null,venueSlug:venue.slug,venueName:venue.name,venueRating:venue.rating??feed?.rating??null,currency,url,
    menuBasePriceMinor:item.price,menuOriginalPriceMinor:item.original_price,baseDiscountPercent,savingMinor:item.original_price-item.price,
    ...extras,priceWithRequiredOptionsMinor,referenceWithSameRequiredOptionsMinor,effectiveDiscountPercent,
    searchDisplayedPriceMinor:money(listing?.price)?listing.price:null,searchDisplayedOriginalMinor:money(listing?.originalPrice)?listing.originalPrice:null,
    searchAgreesWithMenuAndExtras:listing&&priceWithRequiredOptionsMinor!==null?listing.price===priceWithRequiredOptionsMinor&&listing.originalPrice===referenceWithSameRequiredOptionsMinor:null,
    availableQuantity:item.purchasable_balance??null,availability:listing?'available_in_search_and_menu':feed?.currentlyOnline?'venue_online_menu_not_disabled':'menu_not_disabled_only',
    minimumOrderMinor:min,meetsMinimumUsingBase,meetsMinimumIncludingRequired,deliveryFeeHeadlineMinor,deliveryEstimateRange:feed?.deliveryEstimateRange??null,
    itemAndDeliveryHeadlineMinor:priceWithRequiredOptionsMinor!==null&&deliveryFeeHeadlineMinor!==null&&meetsMinimumUsingBase===true?priceWithRequiredOptionsMinor+deliveryFeeHeadlineMinor:null,
    membershipOnly:item.is_wolt_plus_only===true,matchedQueries:queries,promotionEvidence:'current menu base and same-item published original price; independent history may be absent',
    foodPromotionBanners:feed?.foodPromotions??[]};
}
async function getPublicMenu(slug,lang) {
  const r=await woltFetch(`${ASSORTMENT}${slug}/assortment`,{auth:false,lang});
  if(!r.ok||!r.json) throw new Error(`Menu HTTP ${r.status}`);
  return r.json;
}
export async function restaurantDeals({lat,lon,queries=['burger','pizza','shaorma','crispy','coaste','paste','sushi','meniu'],venueSlugs=[],minDiscountPercent=20,limit=15,venueLimit=10,lang='ro',maxPerVenue=3,includeMembershipOnly=false,persistHistory=true,historyDir}={}) {
  const feedPromise=fetchRestaurantFeed({lat,lon,lang}).catch(()=>[]);
  const searches=await mapPool([...new Set(queries)],3,async query=>{
    try{return {query,items:await searchItems(query,{lat,lon,mode:'restaurant',lang})};}
    catch(e){return {query,items:[],error:e.status?`Wolt HTTP ${e.status}`:'Search failed'};}
  });
  const feed=await feedPromise,feedBySlug=new Map(feed.map(v=>[v.slug,v]));
  const listing=new Map(),venueCandidates=new Map();
  for(const search of searches)for(const item of search.items){
    if(!slugOk(item.venueSlug)||!/^[a-f0-9]{24}$/i.test(item.itemId||''))continue;
    const key=`${item.venueSlug}:${item.itemId}`,prior=listing.get(key);
    listing.set(key,{...item,queries:[...new Set([...(prior?.queries||[]),search.query])]});
    if(money(item.price)&&money(item.originalPrice)&&item.originalPrice>item.price){
      const p=pct(item.originalPrice,item.price);if(p>=Math.max(1,minDiscountPercent-3))venueCandidates.set(item.venueSlug,Math.max(venueCandidates.get(item.venueSlug)||0,p));
    }
  }
  const itemVenues=[...venueCandidates].sort((a,b)=>b[1]-a[1]).map(([slug])=>slug);
  const bannerVenues=feed.filter(v=>v.foodPromotions.length).map(v=>v.slug);
  // Prefer proven item deals first, reserve slots for banner discovery; explicit
  // familiar restaurants receive first priority without assuming personal taste.
  const slugs=[...new Set([...venueSlugs.filter(slugOk),...itemVenues.slice(0,Math.max(1,venueLimit-3)),...bannerVenues,...itemVenues])].slice(0,venueLimit);
  const scanned=await mapPool(slugs,3,async slug=>{
    try {const [venue,menu]=await Promise.all([getVenue(slug,{fresh:true}),getPublicMenu(slug,lang)]);
      if(venue.productLine!=='restaurant')return {slug,error:'Not confirmed restaurant',deals:[],history:[]};
      const f=feedBySlug.get(slug);let history=[],deals=[];
      for(const item of menu.items||[]){
        if(!availableMenuItem(item))continue;
        history.push({venueSlug:slug,itemId:item.id,price:item.price,originalPrice:money(item.original_price)?item.original_price:null});
        const l=listing.get(`${slug}:${item.id}`);
        const deal=exactRestaurantDeal({item,optionDefs:menu.options,venue,feed:f,listing:l,queries:l?.queries||[],minDiscountPercent,includeMembershipOnly});
        if(deal)deals.push(deal);
      }
      return {slug,name:venue.name,deals,history,menuCount:menu.items?.length??0,loadingStrategy:menu.loading_strategy??null};
    } catch(e){return {slug,error:e.status?`Wolt HTTP ${e.status}`:'Public menu review failed',deals:[],history:[]};}
  });
  const history=recordObservations(scanned.flatMap(v=>v.history),{persist:persistHistory,dir:historyDir??join(process.env.WOLT_STATE_DIR||join(homedir(),'.wolt-mcp'),'restaurant-prices')});
  const all=scanned.flatMap(v=>v.deals).map(d=>({...d,priceHistory:history.get(`${d.venueSlug}:${d.itemId}`)??null}));
  // Rank well-evidenced item offers before less certain required option pricing.
  const availabilityRank=d=>d.availability==='available_in_search_and_menu'?2:d.availability==='venue_online_menu_not_disabled'?1:0;
  all.sort((a,b)=>Number(b.requiredPricingKnown)-Number(a.requiredPricingKnown)||
    Number(b.meetsMinimumUsingBase===true)-Number(a.meetsMinimumUsingBase===true)||
    availabilityRank(b)-availabilityRank(a)||
    Number(b.priceHistory?.status==='historically_supported')-Number(a.priceHistory?.status==='historically_supported')||
    (b.effectiveDiscountPercent??b.baseDiscountPercent)-(a.effectiveDiscountPercent??a.baseDiscountPercent)||b.savingMinor-a.savingMinor||a.menuBasePriceMinor-b.menuBasePriceMinor);
  const countByVenue=new Map(),deals=[];
  for(const d of all){if((countByVenue.get(d.venueSlug)||0)>=maxPerVenue)continue;deals.push(d);countByVenue.set(d.venueSlug,(countByVenue.get(d.venueSlug)||0)+1);if(deals.length>=limit)break;}
  const proven=new Set(all.map(d=>d.venueSlug));
  const banners=feed.filter(v=>v.foodPromotions.length&&!proven.has(v.slug)).slice(0,10).map(v=>({...v,promotionEvidence:'conditional venue banner only; no verified qualifying exact item found in scanned menus'}));
  return {queries:searches.map(s=>({query:s.query,results:s.items.length,...(s.error?{error:s.error}:{})})),scannedVenues:scanned.map(({slug,name,error,menuCount,loadingStrategy,deals})=>({slug,name,error,menuCount,loadingStrategy,exactDealCount:deals.length})),deals,conditionalBanners:banners,notice:'Exact current and original menu base prices use the same item. Required options are added only when their minimum is known. Search and menu may differ because of packaging or changing prices. Delivery is a headline, not checkout; service fee and eligibility unknown. Membership-only deals excluded by default. Published discounts are not independent historical proof unless priceHistory supports them. No basket was modified.'};
}
