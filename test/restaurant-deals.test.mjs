import assert from 'node:assert/strict';
import { restaurantOffers,restaurantRequiredExtras,exactRestaurantDeal,restaurantDeals } from '../mcp/lib/restaurant-deals.js';
import { summarizeFoodOrders } from '../mcp/lib/food-inspiration.js';
import { SHOPPING_TOOLS,checkShoppingRequest } from '../mcp/lib/shopping-policy.js';
import { setFetchImpl } from '../mcp/lib/http.js';
const slug='test-restaurant',id='aaaaaaaaaaaaaaaaaaaaaaaa';
const item={id,name:'Burger',price:4095,original_price:5850,allowed_delivery_methods:['homedelivery'],options:[{option_id:'pack',name:'Ambalaj',multi_choice_config:{total_range:{min:1,max:1},free_selections:0},prerequisite_values:[]},{option_id:'drink',multi_choice_config:{total_range:{min:0,max:1}}}]};
const defs=[{id:'pack',values:[{name:'Ambalaj',price:200}]}];
const venue={slug,name:'Test Restaurant',country:'ROU',currency:'RON',minimumOrder:3500};
const v={slug,id:'bbbbbbbbbbbbbbbbbbbbbbbb',name:'Test Restaurant',product_line:'restaurant',online:true,delivers:true,delivery_price_int:0,promotions:[{text:'40% la articolele selectate'},{text:'0 RON taxă de livrare'}]};
const feed=restaurantOffers({sections:[{items:[{venue:v},{venue:{...v,slug:'pickup',delivers:false}},{venue:{...v,slug:'closed',online:false}},{venue:{...v,slug:'grocery',product_line:'grocery'}}]}]});
assert.equal(feed.length,1);assert.deepEqual(feed[0].foodPromotions,['40% la articolele selectate']);assert.deepEqual(feed[0].deliveryPromotions,['0 RON taxă de livrare']);
assert.equal(restaurantRequiredExtras(item,defs).minimumRequiredExtrasMinor,200);
assert.equal(restaurantRequiredExtras(item,[]).minimumRequiredExtrasMinor,null);
assert.equal(restaurantRequiredExtras({...item,options:[{option_id:'pack',multi_choice_config:{total_range:{min:1}},prerequisite_values:['x']}]},defs).minimumRequiredExtrasMinor,null);
assert.equal(restaurantRequiredExtras({...item,options:[{option_id:'pack',multi_choice_config:{total_range:{min:2}}}]},defs).minimumRequiredExtrasMinor,null);
const listing={price:4295,originalPrice:6050,deliveryFee:0,citySlug:'timisoara',country:'rou',currency:'RON'};
const d=exactRestaurantDeal({item,optionDefs:defs,venue,feed:feed[0],listing});
assert.equal(d.priceWithRequiredOptionsMinor,4295);assert.equal(d.referenceWithSameRequiredOptionsMinor,6050);assert.equal(d.savingMinor,1755);assert.equal(d.baseDiscountPercent,30);assert.equal(d.effectiveDiscountPercent,29);assert.equal(d.searchAgreesWithMenuAndExtras,true);assert.equal(d.itemAndDeliveryHeadlineMinor,4295);
assert.equal(exactRestaurantDeal({item:{...item,original_price:null},optionDefs:defs,venue,feed:feed[0]}),null); // never infer from banner
assert.equal(exactRestaurantDeal({item:{...item,purchasable_balance:0},optionDefs:defs,venue}),null);
assert.equal(exactRestaurantDeal({item:{...item,is_wolt_plus_only:true},optionDefs:defs,venue}),null);
assert.equal(exactRestaurantDeal({item,optionDefs:defs,venue:{...venue,minimumOrder:5000}}).itemAndDeliveryHeadlineMinor,null);
assert.equal(exactRestaurantDeal({item,optionDefs:[],venue,listing}).priceWithRequiredOptionsMinor,null);
assert.equal(exactRestaurantDeal({item,optionDefs:defs,venue,listing:{...listing,price:4500}}).searchAgreesWithMenuAndExtras,false);
assert.equal(exactRestaurantDeal({item,optionDefs:defs,venue,listing,minDiscountPercent:30}),null); // required packaging reduces effective discount below 30%
const summary=summarizeFoodOrders({orders:[{venue_name:'Local',status:'completed',purchase_id:'secret',total_amount:100,items:[{name:'Burger'}],payment_method:'secret'}, {venue_name:'Local',status:'delivered',items:[{name:'Burger'}]}, {venue_name:'Other',status:'cancelled'}, {venue_name:'Kaufland',status:'complete'}]});
assert.deepEqual(summary.venues,[{venue:'Local',count:2,dishes:[{name:'Burger',count:2}]}]);assert(!JSON.stringify(summary).includes('secret'));
assert(SHOPPING_TOOLS.has('restaurant_deals')&&SHOPPING_TOOLS.has('nearby_restaurant_offers')&&SHOPPING_TOOLS.has('food_order_inspiration'));
const history='https://consumer-api.wolt.com/order-tracking-api/v1/order_history/';
assert.equal(checkShoppingRequest(history+'?limit=30&skip=0','GET',true),true);
for (const path of ['purchase/abcdef','?limit=31&skip=0','?limit=30&skip=100','?limit=15&skip=0&other=1','?limit=30&limit=1&skip=0']) assert.throws(()=>checkShoppingRequest(history+path,'GET',true));
assert.throws(()=>checkShoppingRequest(history+'?limit=30&skip=0','POST',true));
// Full public workflow fixture; never send account credentials to catalog endpoints.
let seen=[];
setFetchImpl(async (url,opts)=>{seen.push({url,method:opts.method,hasAuth:Object.keys(opts.headers).some(k=>k.toLowerCase()==='authorization')});const u=new URL(url);let j;
  if(u.pathname==='/v1/pages/front')j={sections:[{items:[{venue:v}]}]};
  else if(u.pathname==='/v1/pages/search')j={sections:[{items:[{menu_item:{id,name:'Burger',venue_id:v.id,venue_name:v.name,price:4295,original_price:6050,currency:'RON',country:'rou',is_available:true},link:{menu_item_details:{product_line:'restaurant',venue_slug:slug,city_slug:'timisoara',delivery_price:0,original_price:6050}}}]}]};
  else if(u.pathname.endsWith('/static'))j={venue:{id:v.id,name:v.name,currency:'RON',country:'rou',product_line:'restaurant'},order_minimum:3500};
  else if(u.pathname.endsWith('/assortment'))j={items:[item],options:defs,loading_strategy:'full'};
  else throw Error(`Unexpected public endpoint ${u.pathname}`);
  return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}});
});
try{const result=await restaurantDeals({lat:45.7,lon:21.2,queries:['burger'],venueLimit:2,persistHistory:false});assert.equal(result.deals.length,1);assert.equal(result.deals[0].priceWithRequiredOptionsMinor,4295);assert.equal(result.deals[0].priceHistory.status,'advertised_only');assert(seen.every(x=>!x.hasAuth));assert(seen.every(x=>x.method==='GET'||(x.method==='POST'&&x.url.endsWith('/search'))));}
finally{setFetchImpl(null);}
console.log('restaurant-deals: exact item, required packaging, banner-only, eligibility, read-only public workflow, bounded private history projection passed');
