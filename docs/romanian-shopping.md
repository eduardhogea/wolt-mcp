# Romanian grocery workflow
This fork adds Romanian units and a RON fallback, and uses conservative cart writes.
The MCP server is unofficial; access can be restricted by Wolt's terms and the
private API may change. It does not place or pay for orders.

## Local use
From the repository, install locked dependencies with Node 22+:
```sh
cd mcp
npm ci --ignore-scripts
npm test
node call.mjs --list
printf '%s' '{"query":"lapte","lat":45.755,"lon":21.229}' | node call.mjs search_products
```

The example coordinates are central Timișoara, not a delivery address. Search is
anonymous; a delivery location selected by the account owner is required before
basket mutation. For a real recipe:

1. Normalize the ingredients into Romanian product names and metric quantities.
2. Use `plan_cart` for candidates; it is a shortlist, not an exact basket. Verify
   the type (including allergies), package size, stock, price per unit, and
   quantity. Automatic default quantities are not trusted.
3. Compare full-package totals for candidate stores and account for delivery,
   fees, and minimum orders. Do not silently substitute. Verify every pick.
4. Only with authorization to add the identified goods, use the actual delivery
   location and pass explicit item IDs, counts/grams, venue slug and currency.
5. Cart changes require a successful existing-basket read and no ambiguous
   retry. Inspect discrepancies before doing anything further; verify the cart
   and preview the checkout. The shopper reviews and checks out on Wolt.

Authentication is separate from code. The upstream project supports an owner-run
login in an isolated browser profile; it saves a renewable Wolt token locally.
Never paste tokens in chat, publish them, or copy authenticated state into this
repository. Keep state outside the checkout with owner-only permissions; review
the source and dependency audit before choosing to connect a real account.
``call.mjs`` deliberately excludes payment-method access, token entry, login, and
account profile reads from its client tool allowlist. It cannot place orders.
