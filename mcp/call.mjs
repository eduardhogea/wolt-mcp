#!/usr/bin/env node
// One-shot local MCP client for recipe and basket workflows. No credentials
// are accepted as input; authentication is performed independently by the
// account owner, using the project's dedicated sign-in flow.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const allowed = new Set([
  "search_products", "search_venues", "get_venue", "get_venue_menu",
  "get_venue_categories", "find_item", "plan_cart", "wolt_status",
  "use_saved_address", "set_location", "get_baskets", "add_to_cart",
  "checkout_preview", "update_cart_item"
]);
const name = process.argv[2];
if (name !== "--list" && !allowed.has(name)) {
  console.error("Choose an allowed tool or --list. Login, token entry, account profile, payment methods and ordering are not exposed.");
  process.exit(2);
}
const args = name === "--list" ? {} : JSON.parse(readFileSync(0, "utf8") || "{}");
if (name === "add_to_cart" && (!args.venue_slug || !args.currency || !args.items?.length)) {
  console.error("Provide a verified venue slug, currency and explicit item quantities.");
  process.exit(2);
}
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL("./server.mjs", import.meta.url))],
  env: { ...process.env }
});
const client = new Client({ name: "local-shopping", version: "1.0.0" }, { capabilities: {} });
try {
  await client.connect(transport);
  const result = name === "--list"
    ? (await client.listTools()).tools.filter(t => allowed.has(t.name))
    : await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
  console.log(JSON.stringify(result));
  if (result.isError) process.exitCode = 1;
} finally {
  await client.close();
}
