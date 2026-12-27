// Wolt auth: persistent token store + auto-refresh.
//
// Wolt's web app uses OAuth-style rotating tokens: a short-lived (~30 min) JWT
// access token and a refresh token. POST authentication.wolt.com/v1/wauth2/
// access_token with grant_type=refresh_token returns a fresh pair.
//
// Keychain mode owns one local refresh-token chain: persist only the latest
// token, never retry a consumed bootstrap token, and coalesce concurrent refresh.
// A browser sharing this chain can invalidate it; use an owner-controlled login
// and close that browser tab after import. No session can outlive server revocation.
// The legacy non-Keychain mode retains its existing bootstrap fallback.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { woltHeaders } from "./headers.js";

const AUTH_URL = "https://authentication.wolt.com/v1/wauth2/access_token";
const STATE_DIR = process.env.WOLT_STATE_DIR || join(homedir(), ".wolt-mcp");
const STATE_FILE = join(STATE_DIR, "tokens.json");
const EXPIRY_MARGIN_MS = 2 * 60 * 1000; // refresh when <2 min left

// Shown (via a tool error) the first time an authed action is attempted with no
// usable token. Written as an instruction to the client model so it relays a
// warm, non-technical setup prompt to the user rather than dumping an error.
export const NEEDS_TOKEN_MESSAGE = (hadExpired) =>
  hadExpired ? "Wolt session expired. Reconnect in the account owner's local sign-in flow."
    : "Wolt account not connected. Search is available; basket management requires owner sign-in. Never paste passwords or tokens into chat.";

const helper = process.env.WOLT_KEYCHAIN_HELPER || null;
const secure = process.env.WOLT_SHOPPING_ONLY === "1" || process.env.WOLT_KEYCHAIN_REQUIRED === "1";
function keychain(action, input) {
  if (!helper || !helper.startsWith("/")) throw new Error("Local Keychain helper is not configured");
  try {
    return execFileSync(helper, [action], { input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], timeout: 30000 });
  } catch {
    throw new Error("Keychain operation failed; account data not released");
  }
}

export function jwtExpiryMs(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).replace(/^Bearer /i, "").split(".")[1], "base64url").toString());
    return payload.exp ? payload.exp * 1000 : null;
  } catch (e) { return null; }
}

function loadState() {
  if (helper) return JSON.parse(keychain("read"));
  if (secure) return {};
  try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch (e) { return {}; }
}

function saveState(state) {
  if (helper) { keychain("write", JSON.stringify(state)); return; }
  if (secure) throw new Error("Keychain required; refusing plaintext token storage");
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
  try { chmodSync(STATE_FILE, 0o600); } catch (e) {}
}

// Merge env seeds into the store (env never overwrites a NEWER stored pair —
// a rotated refresh token in the file beats a stale one in the settings form).
function currentState() {
  const state = loadState();
  if (secure || helper) return state;
  const envAccess = (process.env.WOLT_BEARER_TOKEN || "").replace(/^Bearer /i, "") || null;
  const envRefresh = process.env.WOLT_REFRESH_TOKEN || null;
  if (envAccess && !state.accessToken) state.accessToken = envAccess;
  if (envRefresh && !state.refreshToken) state.refreshToken = envRefresh;
  // env access token newer than the stored one (user pasted a fresh one) → take it
  const envExp = jwtExpiryMs(envAccess), storedExp = jwtExpiryMs(state.accessToken);
  if (envAccess && envExp && (!storedExp || envExp > storedExp)) state.accessToken = envAccess;
  return state;
}

// Cookie-sourced tokens arrive wrapped: URL-encoded and/or JSON-quoted (e.g.
// %22abc%22), sometimes several layers deep. Unwrap all layers.
export function unwrapToken(raw) {
  let t = String(raw ?? "").trim();
  for (let i = 0; i < 6; i++) {
    const prev = t;
    t = t.replace(/^Bearer /i, "").trim();
    if (t.startsWith('"') && t.endsWith('"') && t.length > 1) t = t.slice(1, -1);
    if (/%[0-9A-Fa-f]{2}/.test(t)) { try { t = decodeURIComponent(t); } catch (e) {} }
    if (t === prev) break;
  }
  return t;
}

// Rotation strategy: Wolt rotates the refresh token on every use. We persist
// the latest rotation in a SEPARATE field (state.rotatedRefreshToken) while
// keeping the user's bootstrap paste pinned in state.refreshToken as fallback.
// Memory-only rotation (the first design) broke across short-lived processes:
// each new process re-used the bootstrap, discarding rotations until Wolt
// invalidated the chain. Persisting into a separate slot survives processes
// without overwriting the bootstrap (which would fork the browser's chain).

// Store tokens pasted via the set_wolt_token tool. A newly pasted refresh
// token becomes the new bootstrap and supersedes any in-memory rotation.
export function setTokens({ accessToken, refreshToken }) {
  const state = currentState();
  if (accessToken) state.accessToken = unwrapToken(accessToken);
  if (refreshToken) { state.refreshToken = unwrapToken(refreshToken); state.rotatedRefreshToken = null; }
  delete state.refreshRotated; // legacy field from the persist-rotation era
  saveState(state);
  return describeTokens();
}

async function postRefresh(refreshToken) {
  const res = await fetch(AUTH_URL, {
    method: "POST",
    redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { ...woltHeaders(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken })
  });
  const body = await res.text();
  if (!res.ok) {
    // Carry the status: callers need to tell "Wolt refused this token" (4xx,
    // the token is dead) from "the request didn't get through" (5xx/network,
    // worth retrying with the same token).
    const err = new Error(`Wolt refresh returned HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const json = JSON.parse(body);
  const access = json.access_token || json.accessToken;
  if (!access) throw new Error("token refresh returned no access_token");
  return { access, refresh: json.refresh_token || json.refreshToken || null };
}

let refreshInFlight = null;

// A 401 from an older request must not rotate a token that another request
// has already refreshed. All concurrent calls share the in-flight refresh.
export async function refreshAccessToken(rejectedAccessToken = null) {
  if (refreshInFlight) return refreshInFlight;
  const state = currentState();
  if (rejectedAccessToken && state.accessToken && state.accessToken !== rejectedAccessToken) {
    return state.accessToken;
  }
  refreshInFlight = rotateToken(state);
  try { return await refreshInFlight; }
  finally { refreshInFlight = null; }
}

async function rotateToken(state) {
  const candidates = helper
    ? [state.refreshToken || state.rotatedRefreshToken].filter(Boolean)
    : [...new Set([state.rotatedRefreshToken, state.refreshToken].filter(Boolean))];
  if (!candidates.length) throw new Error("No local refresh token stored; the browser owns renewal. Open Wolt if its session is stale.");
  let lastErr = null;
  for (const candidate of candidates) {
    try {
      const { access, refresh } = await postRefresh(candidate);
      if (helper) { state.refreshToken = refresh || candidate; delete state.rotatedRefreshToken; }
      else if (refresh) state.rotatedRefreshToken = refresh; // separate slot — bootstrap stays pinned
      state.accessToken = access;
      saveState(state);
      return access;
    } catch (e) { lastErr = e; }
  }
  const err = new Error(`token refresh failed: ${lastErr.message} — reconnect through the local owner sign-in flow`);
  if (lastErr.status) err.status = lastErr.status;
  throw err;
}

// Only an explicitly authorized local owner import may use this function.
// A failed refresh never replaces the existing Keychain entry. In particular,
// do not persist a newly imported cookie before Wolt confirms that it is valid.
export async function importRefreshToken(raw) {
  if (!helper || !secure) throw new Error("Local Keychain import required");
  if (refreshInFlight) await refreshInFlight;
  const candidate = unwrapToken(raw);
  if (!candidate) throw new Error("Missing session");
  const { access, refresh } = await postRefresh(candidate);
  saveState({ accessToken: access, refreshToken: refresh || candidate });
  return describeTokens();
}

// Browser-owned mode: the official site owns refresh. Save only a verified
// short-lived access credential. Never import or rotate its refresh cookie.
export async function importBrowserAccessToken(raw,{lat,lon}={}) {
  if(!helper||!secure)throw new Error("Local Keychain import required");
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error("Saved delivery location required");
  const access=unwrapToken(raw);
  if(access.length<20||access.length>16000||/\s/.test(access))throw new Error("Invalid browser access credential");
  const expiry=jwtExpiryMs(access);if(expiry!==null&&expiry<=Date.now())throw new Error("Browser access expired");
  // Only the already-allowed read-only basket endpoint, discard its body.
  const url=`https://consumer-api.wolt.com/order-xp/web/v1/pages/baskets?lat=${lat}&lon=${lon}`;
  const r=await fetch(url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(15000),headers:woltHeaders({token:access})});
  try{await r.body?.cancel()}catch{}
  if(!r.ok)throw new Error(`Browser session rejected: HTTP ${r.status}`);
  saveState({accessToken:access});
  return describeTokens();
}

// Valid access token, refreshing if needed. Throws with guidance if impossible.
export async function getAccessToken() {
  const state = currentState();
  const exp = jwtExpiryMs(state.accessToken);
  if (state.accessToken && exp && exp - Date.now() > EXPIRY_MARGIN_MS) return state.accessToken;
  // Wolt's __wtoken is opaque (not a JWT) so its expiry can't be read. Use it
  // optimistically rather than forcing a refresh that may fail — a stale token
  // surfaces as a 401, which the caller retries with forceRefresh.
  if (state.accessToken && !exp) return state.accessToken;
  if (state.refreshToken) return refreshAccessToken();
  if (state.accessToken && exp && exp > Date.now()) return state.accessToken; // inside margin but alive
  throw new Error(NEEDS_TOKEN_MESSAGE(!!state.accessToken));
}

// Snapshot/restore the whole token store. Used by the browser login: a stale
// cookie harvested from the profile must not replace tokens that still work.
export function snapshotTokens() {
  return JSON.stringify(loadState());
}

// Restores the snapshot WITHOUT discarding anything newer that landed while it
// was held: another tool call can refresh in parallel, and Wolt invalidates a
// refresh token the moment it's used, so writing a rotated one back would break
// the very chain the snapshot exists to protect. Returns false if the store
// couldn't be written (a full or unwritable ~/.wolt-mcp) — the caller is then
// holding tokens it must tell the user about, not swallow.
export function restoreTokens(snapshot) {
  try {
    const before = JSON.parse(snapshot);
    const now = loadState();
    const state = { ...before };
    if (now.rotatedRefreshToken && now.rotatedRefreshToken !== before.rotatedRefreshToken) {
      state.rotatedRefreshToken = now.rotatedRefreshToken; // rotated since the snapshot — it's the live one
    }
    const nowExp = jwtExpiryMs(now.accessToken), beforeExp = jwtExpiryMs(before.accessToken);
    if (now.accessToken && nowExp && (!beforeExp || nowExp > beforeExp)) state.accessToken = now.accessToken;
    saveState(state);
    return true;
  } catch (e) { return false; }
}

export function describeTokens() {
  const state = currentState();
  const exp = jwtExpiryMs(state.accessToken);
  return {
    accessTokenStored: !!state.accessToken,
    accessTokenMinutesLeft: exp ? Math.round((exp - Date.now()) / 60000) : null,
    refreshTokenStored: !!(state.refreshToken || state.rotatedRefreshToken),
    autoRefresh: !!(state.refreshToken || state.rotatedRefreshToken),
    storage: helper ? "macOS Keychain" : secure ? "not configured" : "local file",
    connectionMode: state.refreshToken||state.rotatedRefreshToken ? "local-refresh" : state.accessToken ? "browser-access" : "disconnected"
  };
}
