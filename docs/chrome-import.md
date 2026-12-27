# Owner-controlled Chrome connection

Use this only if already signed into Wolt in your own Chrome profile and aware of the risks of the unofficial API. This one-time importer uses optional, narrowly scoped Chrome host permissions and native messaging. The browser requests consent at click time. The only cookie read by the code is Wolt's `__wrtoken`, from an exact Wolt domain. It never uses the clipboard, logs, extension storage, card data, or other sites. The local host accepts one credential from its assigned extension, validates it with Wolt, and keeps it in macOS Keychain. It replies only with success/failure. Chrome permissions are removed after the attempt. Remove the extension afterward.

Sharing a refresh-token chain may result in Wolt requiring another sign-in in Chrome or elsewhere. The token is sensitive and has broad upstream permissions; the shopping client is restricted to catalog and basket endpoints, not payments. Checkout always occurs in the official Wolt app/site.

Install the extension only from the repository after generating a local manifest key (public key only) and a native messaging host manifest restricted to the resulting extension origin. Never grant permissions for other domains.

Session reliability: all local runner and import processes must share the same OS-level lock. Authenticated requests inside a process coalesce refreshes; a late 401 reuses an already-rotated access token. A failed owner import never overwrites an existing Keychain session. Do not keep a shared browser token chain active in parallel. Wolt may revoke a session at any time: no keepalive, background cookie access, or indefinite sign-in guarantee is provided. If Wolt rejects a refresh, reconnect with explicit owner consent.
