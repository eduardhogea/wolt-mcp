import { parseIngredientLine } from "./recipe.js";

const number = x => Number.isFinite(x) && x > 0;
const metric = (amount, unit) => {
  const u = String(unit || "").toLowerCase();
  if (["g","gram","grams","grame","gr"].includes(u)) return {amount,unit:"g"};
  if (["kg","kilogram","kilograms","kilograme"].includes(u)) return {amount:amount*1000,unit:"g"};
  if (["ml"].includes(u)) return {amount,unit:"ml"};
  if (["l","liter","liters","litre","litres","litru","litri"].includes(u)) return {amount:amount*1000,unit:"ml"};
  if (["buc","bucată","bucăți","bucati","piece","pieces","pcs","pachet","pachete","pack","packs"].includes(u)) return {amount,unit:"piece"};
  return null;
};
function packText(s) {
  const t = String(s || "").trim();
  const m = t.match(/^(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|buc\.?|bucăți|bucati|pcs|pieces?)$/i);
  if (!m) return null;
  return metric(Number(m[2].replace(",",".")) * (m[1]?Number(m[1]):1),m[3].replace(".",""));
}
export function packageSize(c) {
  const counts=[...String(c.name||"").matchAll(/(?:^|[^\d])([1-9]\d{0,2})\s*(?:buc(?:ăți|ati)?|pcs|pieces?)\b/gi)];
  const namedCount=counts.length===1?Number(counts[0][1]):null;
  if(namedCount&&namedCount>1 && (!c.unitSizeType||c.unitSizeType==="number-of-pieces") && (!c.unitInfo||/buc|piece|pcs/i.test(c.unitInfo))) {
    return {amount:namedCount,unit:"piece",source:"explicit Wolt product-name pack count"};
  }
  // Explicit Wolt metadata is preferred; a generic "1 piece" means one sales
  // unit, not necessarily one fruit/egg. Never infer net mass from a description.
  if (number(c.unitSizeValue)) {
    const unit = {"weight-in-grams":"g","volume-in-milliliters":"ml","number-of-pieces":"piece"}[c.unitSizeType];
    if (unit && (unit!=="piece"||c.unitSizeValue>1)) return {amount:c.unitSizeValue,unit,source:"Wolt structured size"};
  }
  const p = packText(c.unitInfo || c.unitSizeText);
  if (p && p.amount>0) return {...p,source:"Wolt package label"};
  // Some catalogs omit structured sizes. Only accept an explicit trailing
  // metric sales-pack label, including an unambiguous multipack expression.
  const tail=String(c.name||"").trim().match(/(?:^|\s)((?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l))$/i);
  const named=tail&&packText(tail[1]);
  return named?{...named,source:"explicit Wolt product-name pack size"}:null;
}
export function quantityTarget(raw){
  const spec=parseIngredientLine(raw);
  return number(spec.quantity)&&spec.unit?metric(spec.quantity,spec.unit):null;
}
export function quantityEstimate(raw,c) {
  const spec = parseIngredientLine(raw);
  if (!number(spec.quantity)) return {status:"unknown",reason:"Ingredient quantity not specified"};
  const target = spec.unit ? metric(spec.quantity,spec.unit) : null;
  if (!target) return {status:"unknown",reason:"Confirm count or convert recipe measures without guessing"};
  if (c.isWeighted) {
    const step=c.sellByWeight?.gramsPerStep, kg=c.sellByWeight?.pricePerKg;
    if (target.unit!=="g" || !number(step) || !number(kg)) return {status:"unknown",reason:"Weighted item's step or price per kg not confirmed"};
    const grams=Math.ceil(target.amount/step)*step;
    return {status:"estimated",count:1,grams,subtotalMinor:Math.ceil(grams*kg/1000),excess:grams-target.amount,unit:"g"};
  }
  const pack=packageSize(c);
  if (!pack || pack.unit!==target.unit || !Number.isInteger(c.price) || c.price<0) return {status:"unknown",reason:"Pack size or price doesn't establish the requested quantity"};
  const count=Math.ceil(target.amount/pack.amount);
  if (count>100 || (Number.isFinite(c.availableQuantity)&&count>c.availableQuantity) ||
    (Number.isFinite(c.maxQuantity)&&count>c.maxQuantity)) return {status:"unknown",reason:"Requested quantity exceeds available packs"};
  return {status:"estimated",count,subtotalMinor:count*c.price,packSize:pack.amount,unit:pack.unit,excess:count*pack.amount-target.amount};
}
export function priceFields(c) {
  const original=Number.isInteger(c.originalPrice)&&c.originalPrice>c.price ? c.originalPrice:null;
  return {
    ...(original!==null ? {originalPrice:original,savingMinor:original-c.price,discountPercent:Math.round((original-c.price)*1000/original)/10} : {}),
    ...(Number.isInteger(c.unitPrice)&&c.unitPrice>=0 ? {unitPrice:c.unitPrice,unitPriceType:c.unitPriceType,unitPriceBase:c.unitPriceBase??null} : {}),
    ...(c.unitInfo ? {unitInfo:c.unitInfo} : {}),
    ...(c.unitSizeValue!=null ? {unitSizeValue:c.unitSizeValue,unitSizeType:c.unitSizeType} : {}),
    ...(c.priceExcludesDeposit ? {priceExcludesDeposit:true} : {}),
    ...(Number.isFinite(c.availableQuantity) ? {availableQuantity:c.availableQuantity} : {})
  };
}
