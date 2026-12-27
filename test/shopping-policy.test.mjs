import assert from "node:assert/strict";
import { SHOPPING_TOOLS, checkShoppingRequest as check } from "../mcp/lib/shopping-policy.js";
assert.equal(check("https://restaurant-api.wolt.com/v1/pages/search", "POST", true), false);
assert.equal(check("https://consumer-api.wolt.com/order-xp/v1/baskets", "POST", true), true);
assert.equal(check("https://consumer-api.wolt.com/order-xp/web/v2/pages/checkout", "POST", true), true);
for (const url of [
  "https://restaurant-api.wolt.com/v3/user/me/payment_methods",
  "https://consumer-api.wolt.com/order-xp/v1/orders",
  "https://consumer-api.wolt.com.evil.example/order-xp/v1/baskets",
  "https://evil.example/order-xp/v1/baskets",
  "https://consumer-api.wolt.com:1234/order-xp/v1/baskets",
  "http://consumer-api.wolt.com/order-xp/v1/baskets",
  "https://consumer-api.wolt.com/order-xp/v1/baskets/../orders"
]) assert.throws(()=>check(url,"POST",true));
assert.throws(()=>check("https://consumer-api.wolt.com/order-xp/v1/baskets","POST",false));
assert(!SHOPPING_TOOLS.has("get_payment_methods"));
assert(!SHOPPING_TOOLS.has("set_wolt_token"));
assert(!SHOPPING_TOOLS.has("login_via_chrome"));
console.log("shopping-policy: payment, order, arbitrary hosts, and token tools blocked");
