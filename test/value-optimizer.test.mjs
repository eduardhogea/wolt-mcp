import assert from 'node:assert/strict';
import {makeChoice,reviewChoice,makeMixedChoices,optimizeChoices} from '../mcp/lib/value-optimizer.js';
import {evidence,recordObservations} from '../mcp/lib/price-history.js';
import {packageSize} from '../mcp/lib/quantity.js';
import {stockUpProposal} from '../mcp/lib/stockup.js';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';import {tmpdir} from 'node:os';
const id=n=>n.toString(16).padStart(24,'0');
const item=(n,slug,price,originalPrice=null,extra={})=>({itemId:id(n),venueSlug:slug,name:'Faina 500g',unitInfo:'500 g',price,originalPrice,availableQuantity:10,...extra});
const store=(slug,min,fee)=>({slug,name:slug,venueId:id(slug==='a'?100:101),minimumOrderMinor:min,feeEstimateMinor:fee});
assert.deepEqual(packageSize({name:'Mirin Vin Din Orez 150 Ml'}),{amount:150,unit:'ml',source:'explicit Wolt product-name pack size'});
assert.equal(makeChoice('700 g faina',item(1,'a',200,300)).subtotalMinor,400);
assert.equal(makeChoice('700 g faina',item(1,'a',200,300)).advertisedSavingMinor,200);
assert.equal(makeChoice('700 g faina',item(1,'a',200,300,{availableQuantity:1})),null);
assert.equal(makeChoice('700 g faina',item(1,'a',200,300,{isWeighted:true})),null);
assert.equal(makeChoice('700 g faina',item(1,'a',200,300,{priceExcludesDeposit:true})),null);
assert.equal(makeChoice('700 g faina',item(1,'a',200,300,{requiredOptions:true})),null);
assert.equal(makeChoice('1 pachet ceapa verde',item(2,'a',199,null,{name:'Ceapa verde',unitInfo:null})).subtotalMinor,199);
assert.equal(makeChoice('700 ml faina',item(1,'a',200,300)),null);
const mixA=item(11,'a',400,null,{name:'Faina 500g',unitInfo:'500 g',availableQuantity:1}),mixB=item(12,'a',120,null,{name:'Faina 200g',unitInfo:'200 g',availableQuantity:1});
assert.equal(makeChoice('700 g faina',mixA),null);
assert.equal(reviewChoice('700 g faina',mixA).completeQuantity,false);
assert.equal(makeChoice('700 g faina',mixB),null);
const mixes=makeMixedChoices('700 g faina',[mixA,mixB]);assert.equal(mixes.length,1);assert.equal(mixes[0].subtotalMinor,520);
assert.equal(optimizeChoices([mixes],[store('a',0,0)]).plans[0].groups[0].items.length,2);
assert.equal(makeMixedChoices('700 g faina',[mixA,{...mixB,venueSlug:'b'}]).length,0);
const now=Date.parse('2026-12-27T12:00:00Z');
const points=[{day:'2026-12-13',price:300},{day:'2026-12-20',price:300},{day:'2026-12-26',price:320}];
assert.equal(evidence(item(1,'a',200,300),points,now).status,'historically_supported');
assert.equal(evidence(item(1,'a',200,500),points,now).status,'advertised_only');
assert.equal(evidence(item(1,'a',200,500),points,now).observedSavingMinor,100);
assert.equal(evidence(item(1,'a',200,300),[{day:'2026-12-26',price:300}],now).observedSavingMinor,0);
const dir=mkdtempSync(join(tmpdir(),'wolt-public-prices-test-'));
try{for(const t of ['2026-12-13','2026-12-20','2026-12-26'])recordObservations([item(1,'a',300)],{dir,now:Date.parse(t+'T00:00:00Z')});const res=recordObservations([item(1,'a',200,300)],{dir,now});assert.equal(res.get('a:'+id(1)).status,'historically_supported');const log=JSON.parse(readFileSync(join(dir,'public-price-history.json')));assert.deepEqual(Object.keys(log),['a:'+id(1)]);assert(log['a:'+id(1)].every(r=>Object.keys(r).every(k=>k==='day'||k==='price')))}finally{rmSync(dir,{recursive:true,force:true})}
const c=(n,slug,price,orig=null)=>makeChoice('500 g faina',item(n,slug,price,orig));
// A huge advertised percentage is not a reason to spend more.
let r=optimizeChoices([[c(1,'a',450,1500),c(2,'a',250,300)]],[store('a',0,50)]);
assert.equal(r.plans[0].subtotalMinor,250);
// Fee-aware split: split saves 300 on items but costs 400 more in fees.
r=optimizeChoices([[c(1,'a',100),c(2,'b',600)],[c(3,'a',400),c(4,'b',100)]],[store('a',0,400),store('b',0,400)]);
assert.equal(r.plans[0].storeCount,1);assert.equal(r.plans[0].estimatedTotalMinor,900);
// Minimum-order constraints: no arbitrary extras; two stores only when both
// independently pass their current thresholds.
r=optimizeChoices([[c(1,'a',100),c(2,'b',300)],[c(3,'a',300),c(4,'b',100)]],[store('a',150,0),store('b',150,0)]);
assert.equal(r.plans[0].storeCount,1);assert.equal(r.plans[0].subtotalMinor,400);
r=optimizeChoices([[c(1,'a',100)],[c(2,'b',100)]],[store('a',150,0),store('b',150,0)]);assert.equal(r.status,'no_feasible_basket');
r=optimizeChoices([[c(1,'a',100),c(2,'b',80)]],[store('a',0,0),store('b',0,null)]);assert.equal(r.rankingBasis,'item_subtotal_only');assert.equal(r.plans[0].estimatedTotalMinor,null);
assert.throws(()=>optimizeChoices([[c(1,'a',100)],[c(1,'a',100)]],[store('a',0,0)]),/consolidate/);
assert.equal(optimizeChoices([[]],[store('a',0,0)]).status,'missing_candidates');
// Stock-up is a separate choice, never the default. Lower unit prices can
// justify more up-front spend only for eligible products within budget.
const flourLine='1 kg faina', options=[makeChoice(flourLine,item(21,'a',500,null,{name:'Faina 1 kg',unitInfo:'1 kg'})),makeChoice(flourLine,item(22,'a',800,1200,{name:'Faina 2 kg',unitInfo:'2 kg'}))];
const strict=optimizeChoices([options],[store('a',0,50)]).plans[0];assert.equal(strict.subtotalMinor,500);
const stock=stockUpProposal(strict,[{line:flourLine,stock_up_eligible:true}],[options],{maxExtraSpendMinor:300});
assert.equal(stock.status,'ok');assert.equal(stock.additionalSpendMinor,300);assert.equal(stock.upgrades[0].extraQuantity,1000);assert.equal(stock.upgrades[0].unitSavingPercent,20);assert.equal(stock.requiresUserChoice,true);assert.equal(stock.stockUpEstimatedTotalMinor,850);
assert.equal(stockUpProposal(strict,[{line:flourLine,stock_up_eligible:false}],[options]).status,'no_qualifying_upgrade');
assert.equal(stockUpProposal(strict,[{line:flourLine,stock_up_eligible:true}],[options],{maxExtraSpendMinor:299}).status,'no_upgrade_within_budget');
assert.equal(stockUpProposal(strict,[{line:flourLine,stock_up_eligible:true}],[options],{minUnitSavingPercent:25}).status,'no_qualifying_upgrade');
// Deterministic generated test cases: compare against brute force, not another
// implementation of the same dynamic programming recurrence.
let seed=433;function rand(n){seed=(seed*1664525+1013904223)>>>0;return seed%n;}
for(let run=0;run<120;run++){
  const stores=[store('a',rand(300),rand(90)),store('b',rand(300),rand(90))];
  const lines=Array.from({length:5},(_,i)=>[c(4*i+1,'a',1+rand(200)),c(4*i+2,'a',1+rand(200)),c(4*i+3,'b',1+rand(200)),c(4*i+4,'b',1+rand(200))]);
  let best=Infinity;
  function brute(i,a,b){if(i===lines.length){if(a&&a<stores[0].minimumOrderMinor||b&&b<stores[1].minimumOrderMinor)return;best=Math.min(best,a+b+(a?stores[0].feeEstimateMinor:0)+(b?stores[1].feeEstimateMinor:0));return;}for(const x of lines[i])brute(i+1,a+(x.venueSlug==='a'?x.subtotalMinor:0),b+(x.venueSlug==='b'?x.subtotalMinor:0));}brute(0,0,0);
  const res=optimizeChoices(lines,stores);assert.equal(res.plans[0]?.estimatedTotalMinor??Infinity,best,`case ${run}`);
}
console.log('value optimizer: live-price evidence, pack sizes, stock, fee/minimum constraints, 120 brute-force comparisons passed');
