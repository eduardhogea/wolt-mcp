#!/usr/bin/env node
// Run directly as the account owner. This is not an MCP/browser tool. The
// temporary Chrome profile has no saved cards or cookies. Only Wolt's session
// cookie is transferred to macOS Keychain; no token is printed.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

if (process.platform !== "darwin") throw new Error("Local login requires macOS Keychain.");
if (!process.env.WOLT_KEYCHAIN_HELPER) throw new Error("Compile and configure the local Keychain helper first.");
if (!stdin.isTTY) throw new Error("Run this only in the owner's Terminal.");
const rl = createInterface({ input: stdin, output: stdout });
const answer = await rl.question("Open a temporary Wolt sign-in window and store the session in your macOS Keychain? Type yes to continue: ");
rl.close();
if (answer.trim().toLowerCase() !== "yes") process.exit(0);
process.env.WOLT_KEYCHAIN_REQUIRED = "1";
const { setTokens, refreshAccessToken, describeTokens, snapshotTokens, restoreTokens } = await import("./lib/auth.js");
const profile = mkdtempSync(join(tmpdir(), "wolt-local-login-"));
chmodSync(profile, 0o700);
const bin = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = spawn(bin, [
  "--user-data-dir=" + profile, "--remote-debugging-pipe", "--no-first-run",
  "--no-default-browser-check", "https://wolt.com/login"
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let pending = new Map(), seq = 0, buf = Buffer.alloc(0);
const rejectAll = () => { for (const p of pending.values()) p.reject(new Error("Login browser closed")); pending.clear(); };
browser.on("error", rejectAll); browser.on("exit", rejectAll);
browser.stdio[3].on("error", rejectAll); browser.stdio[4].on("error", rejectAll);
browser.stdio[4].on("data", chunk => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const end = buf.indexOf(0); if (end < 0) break;
    const raw = buf.subarray(0, end).toString("utf8"); buf = buf.subarray(end+1);
    let response; try { response = JSON.parse(raw); } catch { continue; }
    const p = pending.get(response.id); if (!p) continue;
    pending.delete(response.id);
    response.error ? p.reject(new Error("Browser request failed")) : p.resolve(response.result || {});
  }
});
function send(method, params = {}, sessionId, timeout = 15000) {
  return new Promise((resolve,reject) => {
    const id = ++seq;
    const t = setTimeout(()=>{pending.delete(id);reject(new Error(`Chrome did not reply to ${method} within ${timeout/1000}s`));},timeout);
    pending.set(id,{resolve:r=>{clearTimeout(t);resolve(r)},reject:e=>{clearTimeout(t);reject(e)}});
    browser.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+"\0");
  });
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let saved = false;
try {
  console.log("Log in only at wolt.com in the opened window. No payment or card details are needed.");
  console.log("Waiting for Chrome to initialize (up to 45 seconds)...");
  await send("Browser.getVersion", {}, undefined, 45000);
  console.log("Private browser connection ready. Complete sign-in in Chrome.");
  const deadline = Date.now()+180000;
  let session, transientFailures=0;
  while (Date.now()<deadline) {
    let targets;
    try { targets = await send("Target.getTargets"); } catch (e) {
      if (++transientFailures >= 2 || browser.exitCode !== null) throw e;
      await sleep(1000); continue;
    }
    const page = targets.targetInfos.find(t=>t.type==="page" && /^https:\/\/(?:[a-z0-9-]+\.)?wolt\.com(?:\/|$)/i.test(t.url));
    if (page) {
      let cookies;
      try {
        if (!session || session.targetId!==page.targetId) {
          const {sessionId} = await send("Target.attachToTarget",{targetId:page.targetId,flatten:true});
          session = {targetId:page.targetId,sessionId};
        }
        ({cookies=[]} = await send("Network.getCookies",{urls:["https://wolt.com/","https://authentication.wolt.com/"]},session.sessionId));
        transientFailures=0;
      } catch (e) {
        session=undefined;
        if (++transientFailures >= 2 || browser.exitCode !== null) throw e;
        await sleep(1000); continue;
      }
      const c = cookies.find(k=>k.name==="__wrtoken" && ["wolt.com",".wolt.com","authentication.wolt.com",".authentication.wolt.com"].includes(k.domain));
      if (c?.value) {
        const previous = snapshotTokens();
        try {
          setTokens({refreshToken:c.value});
          await refreshAccessToken();
          saved = describeTokens().refreshTokenStored;
          if (!saved) throw new Error("Session not saved");
        } catch {
          restoreTokens(previous);
          throw new Error("Wolt session could not be validated. No credentials were printed.");
        }
        break;
      }
    }
    await sleep(1200);
  }
  if (!saved) throw new Error("Sign-in not completed; try again from Terminal.");
  console.log("Wolt session connected. You can close this Terminal.");
} catch (e) {
  console.error("Connection failed: " + e.message);
  process.exitCode = 1;
} finally {
  // A pipe (not TCP port) is used for debugging, and the isolated profile is
  // disposable. It cannot access the regular browser's card-filled profile.
  try { if (browser.exitCode === null) await send("Browser.close", {}, undefined, 2000); } catch {}
  if (browser.exitCode === null) browser.kill("SIGTERM");
  await sleep(500);
  rmSync(profile,{recursive:true,force:true});
}
