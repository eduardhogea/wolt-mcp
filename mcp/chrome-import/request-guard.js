// A nonblocking observer limited to two explicitly approved read-only Wolt
// endpoints. Do not touch cookies, bodies, responses, payment/order requests,
// other headers, third-party sites, redirects, or requests from other origins.
export const REQUEST_FILTER={urls:["https://consumer-api.wolt.com/order-xp/web/v1/pages/baskets*","https://consumer-api.wolt.com/v1/pages/front*"],types:["xmlhttprequest"]};
const paths=new Set(["/order-xp/web/v1/pages/baskets","/v1/pages/front"]);
export function readWoltAccessHeader(details){
  if(details?.method!=="GET"||details.type!=="xmlhttprequest"||details.initiator!=="https://wolt.com"||details.tabId<0)return null;
  let u;try{u=new URL(details.url)}catch{return null}
  if(u.origin!=="https://consumer-api.wolt.com"||u.username||u.password||!paths.has(u.pathname))return null;
  const h=(details.requestHeaders||[]).find(x=>typeof x.name==='string'&&x.name.toLowerCase()==='authorization');
  const token=typeof h?.value==='string'?h.value.match(/^Bearer ([^\s]{20,16000})$/i)?.[1]:null;
  return token||null;
}
