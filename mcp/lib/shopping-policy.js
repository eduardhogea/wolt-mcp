export const SHOPPING_TOOLS = new Set([
  "search_products", "search_deals", "nearby_grocery_offers", "restaurant_deals", "nearby_restaurant_offers", "food_order_inspiration", "search_venues", "get_venue", "get_venue_menu",
  "get_venue_categories", "find_item", "plan_cart", "wolt_status", "value_candidates", "optimize_value_cart",
  "use_saved_address", "set_location", "get_baskets", "add_to_cart",
  "checkout_preview", "update_cart_item"
]);

export function checkShoppingRequest(raw, method = "GET", auth = false) {
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash) {
    throw new Error("Blocked nonstandard Wolt request");
  }
  const route = u.pathname, host = u.hostname, verb = method.toUpperCase();
  const is = (h, v, p) => host === h && verb === v && p.test(route);
  const c = "consumer-api.wolt.com", r = "restaurant-api.wolt.com";
  const publicRoute = is(r,"POST",/^\/v1\/pages\/search$/) ||
    is(c,"GET",/^\/v1\/pages\/front$/) ||
    is(c,"GET",/^\/order-xp\/web\/v1\/pages\/venue\/slug\/[a-z0-9-]+\/static$/i) ||
    is(c,"GET",/^\/order-xp\/web\/v1\/pages\/venue\/[a-f0-9]{24}\/item\/[a-f0-9]{24}$/i) ||
    is(c,"GET",/^\/consumer-api\/consumer-assortment\/v1\/venues\/slug\/[a-z0-9-]+\/assortment(?:\/categories\/slug\/[a-z0-9%-]+)?$/i) ||
    is(c,"POST",/^\/consumer-api\/consumer-assortment\/v1\/venues\/slug\/[a-z0-9-]+\/assortment\/items(?:\/search)?$/i);
  if (publicRoute) return false; // never attach account credentials to catalog requests
  const basketRoute = is(r,"GET",/^\/v2\/delivery\/info$/) ||
    is(c,"GET",/^\/order-xp\/web\/v1\/pages\/baskets$/) ||
    is(c,"POST",/^\/order-xp\/v1\/baskets(?:\/bulk\/delete)?$/) ||
    is(c,"POST",/^\/order-xp\/web\/v2\/pages\/checkout$/);
  // The only account-history route enabled: bounded list for user-requested
  // restaurant inspiration. No purchase IDs, individual receipts or detail
  // endpoints can be fetched via the restricted runner.
  const historyList=is(c,"GET",/^\/order-tracking-api\/v1\/order_history\/$/);
  if(historyList&&auth&&[...u.searchParams.keys()].every(k=>k==="limit"||k==="skip")&&u.searchParams.getAll("limit").length===1&&u.searchParams.getAll("skip").length===1&&/^([1-9]|[12][0-9]|30)$/.test(u.searchParams.get("limit"))&&/^(0|[1-9][0-9]?)$/.test(u.searchParams.get("skip")))return true;
  if (basketRoute && auth) return true;
  throw new Error("This endpoint is unavailable in the shopping-only profile");
}
