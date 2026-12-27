import { woltFetch } from './http.js';
const clean=x=>typeof x==='string'?x.trim().replace(/\s+/g,' ').slice(0,120):null;
// Deliberate projection: no address, timestamps, order IDs, payment amounts,
// receipts, emails, tracking links, raw response or account identifiers.
export function summarizeFoodOrders(payload){
  const source=Array.isArray(payload?.orders)?payload.orders:[];
  const places=new Map();let excluded=0;
  for(const order of source){
    const status=String(order?.status||'').toLowerCase();
    if(order?.is_active||/cancel|failed|reject|refund/.test(status)){excluded++;continue;}
    const venue=clean(order?.venue_name);if(!venue){excluded++;continue;}
    if(order?.product_line==='grocery'||order?.venue?.product_line==='grocery'||/\b(kaufland|carrefour|auchan|penny|profi|mega image|lidl|market|supermarket)\b/i.test(venue)){excluded++;continue;}
    const c=places.get(venue)||{venue,count:0,dishes:new Map()};c.count++;
    const items=Array.isArray(order?.items)?order.items:[];
    for(const it of items){const name=clean(it?.name??it?.item_name);if(name)c.dishes.set(name,(c.dishes.get(name)||0)+1);}
    places.set(venue,c);
  }
  return {ordersScanned:source.length,excluded,venues:[...places.values()].sort((a,b)=>b.count-a.count).map(v=>({venue:v.venue,count:v.count,dishes:[...v.dishes].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([name,count])=>({name,count}))})),note:'Past orders are inspiration, not proof of personal taste. No payments, order IDs or personal details are returned. Item names appear only if the list response includes them.'};
}
export async function foodInspiration({limit=30,skip=0}={}){
  const r=await woltFetch(`https://consumer-api.wolt.com/order-tracking-api/v1/order_history/?limit=${limit}&skip=${skip}`);
  if(!r.ok)throw new Error(`Order summary unavailable: HTTP ${r.status}`);
  return summarizeFoodOrders(r.json);
}
