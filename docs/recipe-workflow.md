# Link to shopping list

Recipe extraction is separate from the authenticated Wolt client. It has no
external dependencies or account tokens. It only extracts ingredient evidence,
not an automatic purchase. Use the exact source URL and cite it in the answer.

1. Recipe sites: read the public link and use the standard Schema.org Recipe
   JSON-LD ingredients/yield. `recipe-tools/extract.mjs` accepts a JSON request via
   stdin: `{"url":"https://..."}` or `{"url":"https://...","html":"<html>..."}`.
   It validates public HTTPS destinations, pins public DNS results, has response
   limits, and stops on denial. If access or structured data is unavailable,
   inspect the source with the supported browser/web reader; do not bypass blocks.
2. YouTube / Shorts: use the video's public description and [Show transcript](https://support.google.com/youtube/answer/15930243)
   or the available browser transcript tool. TikTok: the [official public oEmbed
   metadata](https://developers.tiktok.com/docs/en/embed-videos) can supply the
   title/caption; inspect available public captions in the browser. Do not fetch
   audio/video, borrow recipes from similar clips, invent amounts, or ask for
   account secrets. The extractor accepts `{"url":"...","description":"...",
   "transcript":"..."}` and returns explicit measured-line candidates for review.
3. Preserve actual measurements, ingredient type, optional ingredients, and
   source yield. If the yield is absent, ask or use the supplied serving count.
   Scale with arithmetic, not invented conversion factors. Ask about ambiguous
   cup/weight conversions, allergies, or optional substitutions only if needed.
4. Subtract pantry ingredients the shopper already has. Check `search_deals`
   for ingredients, `nearby_grocery_offers` for current delivery and minimums,
   then `plan_cart` for candidate stores and full-pack quantity estimates.
   Compare exact product form, quantity, price per unit, advertised savings,
   all applicable fees, minimum order, expiry and availability; do not add
   surplus goods just to meet a discount without user approval.
5. The plan is provisional. For a requested real cart, verify every catalog
   item and exact package count or grams; call `add_to_cart` with explicit values.
   Re-read the basket and preview checkout before reporting total or discount.
   The shopper pays only through the official Wolt app/site.

Example standalone test:
```sh
cd recipe-tools
npm test
printf '%s' '{"url":"https://example.com/recipe","html":"..."}' | node extract.mjs
```
