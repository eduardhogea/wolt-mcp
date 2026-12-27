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

## Secure local Mac profile
Authentication is separate from code. The shopping-only profile refuses
plaintext token storage, only accepts the owner-controlled macOS Keychain
helper, enforces an endpoint allowlist, and blocks redirects. It does not expose
payment-method, payment, order placement, or general account tools.

Compile the native Keychain helper and configure its absolute path:
```sh
swiftc keychain/wolt-keychain.swift -o keychain/wolt-keychain
export WOLT_KEYCHAIN_HELPER="$PWD/keychain/wolt-keychain"
node connect-local.mjs
```
The owner signs in at wolt.com in a disposable, isolated Chrome profile with a
private debugging pipe, not an open debugging port. Only the Wolt session
credential is saved in the local Keychain. No card input is required. Never paste
tokens in chat, publish them, or copy authenticated state into this repository.
Review source and audit before connecting. For revocation, sign out/revoke the
Wolt session through the official service and delete the Keychain item with the
helper's `delete` action. A renewable consumer token is sensitive and has broad
upstream permissions: the local tool restrictions do not narrow it at Wolt.
Always pay directly in the official app/site.
``call.mjs`` deliberately excludes payment-method access, token entry, login, and
account profile reads from its client tool allowlist. It cannot place orders.
