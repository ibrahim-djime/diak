const TOKEN_ISSUER = (projectId) => `https://securetoken.google.com/${projectId}`;
const MAX_BODY_BYTES = 2048;
const MAX_SEARCH_PER_MINUTE = 8;
const MAX_SEARCH_PER_DAY = 100;
const MAX_REGISTER_PER_HOUR = 6;

let cachedKeys = null;
let cachedKeysExpiresAt = 0;

function jsonResponse(body, status, origin, allowedOrigin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  if (origin && allowedOrigin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
    headers["Access-Control-Max-Age"] = "600";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return null;
  const configured = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return configured.includes(origin) ? origin : null;
}

function decodeBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function getFirebaseKeys() {
  if (cachedKeys && cachedKeysExpiresAt > Date.now()) return cachedKeys;
  const response = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com", {
    cf: { cacheTtl: 3600, cacheEverything: true }
  });
  if (!response.ok) throw new Error("Firebase signing keys are unavailable.");
  const result = await response.json();
  if (!Array.isArray(result.keys)) throw new Error("Firebase signing keys are invalid.");
  cachedKeys = result.keys;
  cachedKeysExpiresAt = Date.now() + 60 * 60 * 1000;
  return cachedKeys;
}

async function verifyFirebaseToken(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer ([A-Za-z0-9._-]+)$/);
  if (!match) return null;

  const parts = match[1].split(".");
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

    const projectId = String(env.FIREBASE_PROJECT_ID || "");
    const now = Math.floor(Date.now() / 1000);
    if (!projectId
      || claims.aud !== projectId
      || claims.iss !== TOKEN_ISSUER(projectId)
      || typeof claims.sub !== "string"
      || claims.sub.length < 1
      || claims.sub.length > 128
      || !Number.isInteger(claims.exp)
      || claims.exp <= now
      || !Number.isInteger(claims.iat)
      || claims.iat > now + 60
      || !Number.isInteger(claims.auth_time)
      || claims.auth_time > now + 60) return null;

    const jwk = (await getFirebaseKeys()).find((key) => key.kid === header.kid);
    if (!jwk) return null;
    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signatureIsValid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    return signatureIsValid ? { uid: claims.sub } : null;
  } catch {
    return null;
  }
}

async function readJson(request) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > MAX_BODY_BYTES) return null;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function validE164(value) {
  return typeof value === "string" && /^\+[1-9]\d{7,14}$/.test(value);
}

async function hashPhone(phone, secret) {
  if (!secret || secret.length < 32) throw new Error("Phone lookup secret is not configured.");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(phone)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function rateLimit(env, uid, request, minuteBucket, dayBucket, perMinute, perDay) {
  const remoteAddress = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipKey = `ip:${await hashPhone(remoteAddress, env.PHONE_INDEX_SECRET)}`;
  const callerKey = `uid:${await hashPhone(uid, env.PHONE_INDEX_SECRET)}`;

  const statement = env.DB.prepare(`
    INSERT INTO request_limits (key, minute_bucket, minute_count, day_bucket, day_count)
    VALUES (?, ?, 1, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      minute_count = CASE
        WHEN request_limits.minute_bucket = excluded.minute_bucket
        THEN request_limits.minute_count + 1 ELSE 1 END,
      minute_bucket = excluded.minute_bucket,
      day_count = CASE
        WHEN request_limits.day_bucket = excluded.day_bucket
        THEN request_limits.day_count + 1 ELSE 1 END,
      day_bucket = excluded.day_bucket
    WHERE (request_limits.minute_bucket != excluded.minute_bucket
           OR request_limits.minute_count < ?)
      AND (request_limits.day_bucket != excluded.day_bucket
           OR request_limits.day_count < ?)
    RETURNING key
  `);
  const results = await env.DB.batch([
    statement.bind(callerKey, minuteBucket, dayBucket, perMinute, perDay),
    statement.bind(ipKey, minuteBucket, dayBucket, perMinute * 3, perDay * 3)
  ]);
  return results.every((result) => Array.isArray(result.results) && result.results.length === 1);
}

async function registerPhone(request, env, uid) {
  const body = await readJson(request);
  if (!body || !validE164(body.phoneE164) || typeof body.enabled !== "boolean") {
    return jsonResponse({ error: "invalid_request" }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  if (!await rateLimit(env, uid, request, Math.floor(now / 3600), Math.floor(now / 86400), MAX_REGISTER_PER_HOUR, 30)) {
    return jsonResponse({ error: "rate_limited" }, 429);
  }

  const phoneHash = await hashPhone(body.phoneE164, env.PHONE_INDEX_SECRET);
  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO phone_index (phone_hash, uid, enabled, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(phone_hash) DO UPDATE SET
        enabled = excluded.enabled,
        updated_at = excluded.updated_at
      WHERE phone_index.uid = excluded.uid
    `).bind(phoneHash, uid, body.enabled ? 1 : 0, now),
    env.DB.prepare(`
      DELETE FROM phone_index
      WHERE uid = ? AND phone_hash != ?
        AND EXISTS (SELECT 1 FROM phone_index WHERE phone_hash = ? AND uid = ?)
    `).bind(uid, phoneHash, phoneHash, uid)
  ]);

  const owner = await env.DB.prepare("SELECT uid FROM phone_index WHERE phone_hash = ?")
    .bind(phoneHash).first();
  if (!owner || owner.uid !== uid) return jsonResponse({ error: "phone_in_use" }, 409);
  return jsonResponse({ ok: true }, 200);
}

async function searchPhone(request, env, uid) {
  const body = await readJson(request);
  if (!body || !validE164(body.phoneE164)) {
    return jsonResponse({ error: "invalid_request" }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  if (!await rateLimit(env, uid, request, Math.floor(now / 60), Math.floor(now / 86400), MAX_SEARCH_PER_MINUTE, MAX_SEARCH_PER_DAY)) {
    return jsonResponse({ error: "rate_limited" }, 429);
  }

  const phoneHash = await hashPhone(body.phoneE164, env.PHONE_INDEX_SECRET);
  const match = await env.DB.prepare(
    "SELECT uid FROM phone_index WHERE phone_hash = ? AND enabled = 1"
  ).bind(phoneHash).first();
  if (!match || match.uid === uid) return jsonResponse({ uid: null }, 404);
  return jsonResponse({ uid: match.uid }, 200);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const permittedOrigin = allowedOrigin(request, env);
    if (request.method === "OPTIONS") {
      if (!permittedOrigin) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": permittedOrigin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
          "Vary": "Origin"
        }
      });
    }

    if (!permittedOrigin || request.method !== "POST") {
      return jsonResponse({ error: "not_found" }, 404);
    }

    const token = await verifyFirebaseToken(request, env);
    if (!token) return jsonResponse({ error: "unauthorized" }, 401, origin, permittedOrigin);

    const path = new URL(request.url).pathname;
    try {
      if (path === "/v1/register") {
        const response = await registerPhone(request, env, token.uid);
        if (response.status === 204) return response;
        return jsonResponse(await response.json(), response.status, origin, permittedOrigin);
      }
      if (path === "/v1/search") {
        const response = await searchPhone(request, env, token.uid);
        return jsonResponse(await response.json(), response.status, origin, permittedOrigin);
      }
      return jsonResponse({ error: "not_found" }, 404, origin, permittedOrigin);
    } catch (error) {
      console.error("Phone lookup request failed:", error.message);
      return jsonResponse({ error: "service_unavailable" }, 503, origin, permittedOrigin);
    }
  }
};
