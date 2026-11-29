import { normalizeUrl, stableId, cleanText, parseRssFeed } from "./feed-parser.js";
import {
  assertBatchWriteSuccess,
  createFirestoreDocumentWrite,
  parseBatchGetResponse
} from "./firestore-write.js";

const FIREBASE_PROJECT_ID = "lumina-analytics";
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
const COLLECTOR_NAME = "Cloudflare Workers";
const COLLECTOR_SOURCE = "cloudflare";
const LOCK_TTL_MS = 6 * 60 * 1000;
const SOURCES = [
  { name: "Africanews", url: "https://www.africanews.com/feed/", category: "Afrique", language: "fr" },
  { name: "BBC Afrique", url: "https://feeds.bbci.co.uk/afrique/rss.xml", category: "Afrique", language: "fr" },
  { name: "DW Afrique", url: "https://rss.dw.com/feeds/rss-afrique/all", category: "Afrique", language: "fr" },
  { name: "Al Jazeera", url: "https://www.aljazeera.com/rss", category: "Monde", language: "en" },
  { name: "Jeune Afrique", url: "https://www.jeuneafrique.com/feed/", category: "Afrique", language: "fr" },
  { name: "The Africa Report", url: "https://www.theafricareport.com/feed/", category: "Afrique", language: "en" },
  { name: "Reuters", url: "https://feeds.reuters.com/Reuters/worldNews", category: "Monde", language: "en" },
  { name: "AP News", url: "https://feeds.apnews.com/feeds/news/topstories", category: "Monde", language: "en" },
  { name: "AFP", url: "https://www.afp.com/fr/rss", category: "Monde", language: "fr" }
];

function base64UrlEncode(obj) {
  const json = typeof obj === "string" ? obj : JSON.stringify(obj);
  const encoder = new TextEncoder();
  const data = encoder.encode(json);
  let binary = "";
  for (let i = 0; i < data.length; i++) binary += String.fromCharCode(data[i]);
  let base64 = btoa(binary);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function importRsaPrivateKey(pem) {
  const pemContents = pem.replace(/-----BEGIN [A-Z ]+-----/g, "").replace(/-----END [A-Z ]+-----/g, "").replace(/\s/g, "");
  const binary = atob(pemContents);
  const buffer = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) buffer[i] = binary.charCodeAt(i);
  return crypto.subtle.importKey("pkcs8", buffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

async function getAccessToken(clientEmail, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now
  };
  const header = { alg: "RS256", typ: "JWT" };
  const signingInput = `${base64UrlEncode(header)}.${base64UrlEncode(payload)}`;
  const key = await importRsaPrivateKey(privateKeyPem);
  const encoder = new TextEncoder();
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(signingInput));
  let sigBinary = "";
  const sigBytes = new Uint8Array(signature);
  for (let i = 0; i < sigBytes.length; i++) sigBinary += String.fromCharCode(sigBytes[i]);
  const sigB64 = btoa(sigBinary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const jwt = `${signingInput}.${sigB64}`;
  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(jwt)}`
  });
  if (!resp.ok) throw new Error(`OAuth2 token failed: ${resp.status}`);
  const data = await resp.json();
  return data.access_token;
}

function firestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(firestoreValue) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, val]) => [k, firestoreValue(val)])) } };
}

async function firestoreRequest(method, path, body, accessToken) {
  const url = `${FIRESTORE_BASE}/${path}`;
  const opts = { method, headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const resp = await fetch(url, opts);
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Firestore ${method} ${path} failed: ${resp.status} ${text}`);
  }
  return resp.text() ? resp.json() : null;
}

async function readDoc(path, accessToken) {
  try {
    return await firestoreRequest("GET", path, null, accessToken);
  } catch (e) {
    if (e.message.includes("404")) return null;
    throw e;
  }
}

async function acquireLock(accessToken) {
  const lockPath = `info_scheduler_locks/collector`;
  const token = `cf-${crypto.randomUUID()}`;
  const now = Date.now();
  const existing = await readDoc(lockPath, accessToken);
  if (existing) {
    const lockUntil = existing.fields?.lockUntil?.timestampValue;
    if (lockUntil) {
      const expiry = new Date(lockUntil).getTime();
      if (expiry > now) return { acquired: false, token, reason: "lock_held" };
    }
  }
  await firestoreRequest("PATCH", lockPath, {
    fields: {
      token: { stringValue: token },
      lockedBy: { stringValue: COLLECTOR_SOURCE },
      collectorName: { stringValue: COLLECTOR_NAME },
      lockUntil: { timestampValue: new Date(now + LOCK_TTL_MS).toISOString() },
      startedAt: { timestampValue: new Date(now).toISOString() },
      updatedAt: { timestampValue: new Date(now).toISOString() }
    }
  }, accessToken);
  return { acquired: true, token };
}

async function releaseLock(token, accessToken) {
  const lockPath = `info_scheduler_locks/collector`;
  try {
    const existing = await readDoc(lockPath, accessToken);
    if (existing && existing.fields?.token?.stringValue === token) {
      await firestoreRequest("DELETE", lockPath, null, accessToken);
    }
  } catch {}
}

async function batchGetDocs(docPaths, accessToken) {
  const resp = await fetch(`${FIRESTORE_BASE}:batchGet`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ documents: docPaths.map((p) => `${FIRESTORE_BASE}/${p}`) })
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`batchGet failed: ${resp.status} ${text}`);
  }
  const data = parseBatchGetResponse(await resp.text());
  const found = new Set();
  for (const result of data) {
    const document = result.found;
    if (document && document.name) found.add(document.name);
  }
  return found;
}

async function writeArticles(articles, accessToken) {
  if (!articles.length) return 0;
  const docPaths = articles.map((a) => `info_articles/${a.id}`);
  const existing = await batchGetDocs(docPaths, accessToken);
  const writes = [];
  for (const article of articles) {
    const docName = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/info_articles/${article.id}`;
    const fields = {
      id: { stringValue: article.id },
      title: { stringValue: article.title },
      description: { stringValue: article.description },
      content: { stringValue: article.content },
      image: { stringValue: article.image },
      sourceId: { stringValue: article.sourceId },
      sourceName: { stringValue: article.sourceName },
      sourceUrl: { stringValue: article.sourceUrl },
      originalUrl: { stringValue: article.originalUrl },
      link: { stringValue: article.link },
      sourceArticleId: { stringValue: article.sourceArticleId },
      category: { stringValue: article.category },
      language: { stringValue: article.language },
      verificationStatus: { stringValue: article.verificationStatus },
      isActive: { booleanValue: article.isActive },
      promotionCount: { integerValue: Number(article.promotionCount || 0) },
      featuredRank: article.featuredRank != null ? { integerValue: article.featuredRank } : { nullValue: null },
      publishedAt: article.publishedAt
        ? { timestampValue: article.publishedAt }
        : { nullValue: null },
      collectedAt: { timestampValue: article.collectedAt },
      updatedAt: { timestampValue: article.updatedAt }
    };
    if (article.region) fields.region = { stringValue: article.region };
    if (article.country) fields.country = { stringValue: article.country };
    if (article.city) fields.city = { stringValue: article.city };
    if (existing.has(docName)) {
      writes.push(createFirestoreDocumentWrite(docName, fields, true));
    } else {
      writes.push(createFirestoreDocumentWrite(docName, fields, false));
    }
  }
  if (!writes.length) return 0;
  const resp = await fetch(`${FIRESTORE_BASE}:batchWrite`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ writes })
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`batchWrite failed: ${resp.status} ${text}`);
  }
  assertBatchWriteSuccess(await resp.json(), writes.length);
  return articles.length;
}

async function upsertSources(sourceResults, accessToken) {
  const now = new Date().toISOString();
  const sourceDocIds = await Promise.all(SOURCES.map(async (source) =>
    (await stableId(normalizeUrl(source.url))).slice(0, 40)
  ));
  const docPaths = sourceDocIds.map((id) => `info_sources/${id}`);
  const existing = await batchGetDocs(docPaths, accessToken);
  const writes = [];
  for (const [index, source] of SOURCES.entries()) {
    const result = sourceResults.get(source.name);
    const sourceDocId = sourceDocIds[index];
    const docName = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/info_sources/${sourceDocId}`;
    const fields = {
      id: { stringValue: sourceDocId },
      name: { stringValue: source.name },
      url: { stringValue: source.url },
      category: { stringValue: source.category },
      language: { stringValue: source.language },
      isActive: { booleanValue: true },
      lastFetchStatus: { stringValue: result && result.status === "fulfilled" ? "ok" : "error" },
      lastFetchedAt: { timestampValue: now },
      lastCollector: { stringValue: COLLECTOR_NAME },
      updatedAt: { timestampValue: now }
    };
    if (existing.has(docName)) {
      writes.push(createFirestoreDocumentWrite(docName, fields, true));
    } else {
      writes.push(createFirestoreDocumentWrite(docName, fields, false));
    }
  }
  if (writes.length) {
    const resp = await fetch(`${FIRESTORE_BASE}:batchWrite`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ writes })
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`batchWrite sources failed: ${resp.status} ${text}`);
    }
    assertBatchWriteSuccess(await resp.json(), writes.length);
  }
}

async function updateFeedState(cycleId, featuredArticleIds, sourceCount, storedCount, accessToken) {
  const now = new Date().toISOString();
  await firestoreRequest("PATCH", "info_feed_state/current", {
    fields: {
      feedCycleId: { stringValue: cycleId },
      featuredArticleIds: { arrayValue: { values: featuredArticleIds.map((id) => ({ stringValue: id })) } },
      featuredCount: { integerValue: featuredArticleIds.length },
      sourceCount: { integerValue: sourceCount },
      collectedArticleCount: { integerValue: storedCount },
      lastCollector: { stringValue: COLLECTOR_NAME },
      collectorSource: { stringValue: COLLECTOR_SOURCE },
      nextExpectedCollector: { stringValue: "GitHub Actions" },
      nextExpectedMinutes: { stringValue: ":15 et :45 UTC" },
      publishedAt: { timestampValue: now },
      updatedAt: { timestampValue: now }
    }
  }, accessToken);
}

export function normalizeArticleForStorage(article, now = new Date()) {
  return {
    ...article,
    publishedAt: article.publishedAt ? new Date(article.publishedAt).toISOString() : null,
    collectedAt: new Date(article.collectedAt || now).toISOString(),
    updatedAt: new Date(article.updatedAt || now).toISOString()
  };
}

export default {
  async scheduled(event, env, ctx) {
    const startTime = Date.now();
    console.log(`[${new Date().toISOString()}] Démarrage collecte RSS via ${COLLECTOR_NAME}...`);

    const clientEmail = env.FIREBASE_CLIENT_EMAIL;
    const privateKeyPem = env.FIREBASE_PRIVATE_KEY;
    if (!clientEmail || !privateKeyPem) {
      console.error("Secrets Firebase manquants : FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY");
      return;
    }

    let accessToken;
    try {
      accessToken = await getAccessToken(clientEmail, privateKeyPem);
    } catch (err) {
      console.error("Échec authentification Firebase:", err.message);
      return;
    }

    const lock = await acquireLock(accessToken);
    if (!lock.acquired) {
      console.log(`ℹ️ Collecte différée : ${lock.reason}`);
      return;
    }

    try {
      const results = await Promise.allSettled(SOURCES.map(async (source) => {
        const response = await fetch(source.url, {
          headers: { "User-Agent": "Lumesys-NewsCollector/1.0", "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml" },
          signal: AbortSignal.timeout(20000)
        });
        if (!response.ok) throw new Error(`Flux RSS ${source.name}: HTTP ${response.status}`);
        const xml = await response.text();
        if (!/<(?:[a-zA-Z0-9_-]+:)?(?:rss|feed|RDF)\b/i.test(xml)) {
          throw new Error(`Réponse non reconnue comme flux RSS/Atom pour ${source.name}`);
        }
        return parseRssFeed(xml, source);
      }));
      const failures = results.filter((r) => r.status === "rejected");
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          console.warn(`⚠️ Source en échec : ${SOURCES[index].name} -> ${result.reason?.message || result.reason}`);
        }
      });

      if (failures.length === SOURCES.length) {
        throw new Error("Toutes les sources RSS ont échoué.");
      }

      const incoming = results.filter((r) => r.status === "fulfilled").flatMap((r) => r.value);
      const unique = new Map();
      incoming.forEach((a) => unique.set(a.id, a));
      const articles = Array.from(unique.values());

      const sourceResults = new Map(SOURCES.map((source, index) => [source.name, results[index]]));
      const sourceCount = SOURCES.length - failures.length;

      await upsertSources(sourceResults, accessToken);
      const fieldsArticles = articles.map((article) => normalizeArticleForStorage(article));
      const storedCount = await writeArticles(fieldsArticles, accessToken);

      const cycleId = `${Date.now()}-cf-${crypto.randomUUID().slice(0, 8)}`;
      const featuredArticleIds = articles.slice(0, 30).map((a) => a.id);

      await updateFeedState(cycleId, featuredArticleIds, sourceCount, storedCount, accessToken);

      const durationMs = Date.now() - startTime;
      console.log(`✓ Collecte ${COLLECTOR_NAME} terminée en ${durationMs} ms (${storedCount} articles, ${sourceCount} sources)`);
    } finally {
      await releaseLock(lock.token, accessToken);
    }
  }
};
