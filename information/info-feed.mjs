const FEED_URL = "https://ibrahim-djime.github.io/lumesys-feed/feed.json";
const HOME_FEED_URL = "https://ibrahim-djime.github.io/lumesys-feed/home-feed.json";
const FEED_INDEX_URL = "https://ibrahim-djime.github.io/lumesys-feed/feed-index.json";
const LOCAL_FEED_URL = new URL("../firebase/functions/publication/feed.json", import.meta.url).href;
const LOCAL_HOME_FEED_URL = new URL("../firebase/functions/publication/home-feed.json", import.meta.url).href;
const MAX_FEED_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

let lastStatus = {
  state: "loading",
  generatedAt: "",
  source: "",
  message: "Chargement du flux d’actualités…",
  articleCount: 0
};
let updateTimer = null;
let lastObservedGeneratedAt = "";
let conditionalETag = "";
let conditionalLastModified = "";
const pageCache = new Map();
const LOCAL_FEED_INDEX_URL = new URL("../firebase/functions/publication/feed-index.json", import.meta.url).href;

function ensureNewFeedButton() {
  if (document.getElementById("lumesys-new-feed")) return;
  const button = document.createElement("button");
  button.id = "lumesys-new-feed";
  button.type = "button";
  button.textContent = "Nouvelles actualités";
  button.hidden = true;
  button.addEventListener("click", () => {
    button.hidden = true;
    window.dispatchEvent(new CustomEvent("lumesys-feed-refresh-requested"));
  });
  const status = document.getElementById("home-info-feed-updated") ||
    document.getElementById("information-status") ||
    document.body;
  status.appendChild(button);
}

async function checkForNewFeed() {
  const url = new URL(FEED_INDEX_URL, window.location.href);
  const headers = { Accept: "application/json" };
  if (conditionalETag) headers["If-None-Match"] = conditionalETag;
  if (conditionalLastModified) headers["If-Modified-Since"] = conditionalLastModified;
  try {
    const response = await fetch(url.href, { headers, cache: "no-store" });
    if (response.status === 304) return;
    if (!response.ok) return;
    conditionalETag = response.headers.get("etag") || "";
    conditionalLastModified = response.headers.get("last-modified") || "";
    const payload = await response.json();
    const generatedAt = parseDate(payload.generatedAt);
    if (!generatedAt || Date.now() - generatedAt > MAX_FEED_AGE_MS) return;
    if (lastObservedGeneratedAt && generatedAt > parseDate(lastObservedGeneratedAt)) {
      ensureNewFeedButton();
      const button = document.getElementById("lumesys-new-feed");
      if (button) button.hidden = false;
      window.dispatchEvent(new CustomEvent("lumesys-feed-new", {
        detail: { generatedAt: new Date(generatedAt).toISOString() }
      }));
    }
    lastObservedGeneratedAt = new Date(generatedAt).toISOString();
  } catch (_) {
    // A notification check must never disturb the current selection.
  }
}

export function startFeedUpdateChecks(initialGeneratedAt) {
  if (initialGeneratedAt) lastObservedGeneratedAt = initialGeneratedAt;
  ensureNewFeedButton();
  if (updateTimer) window.clearInterval(updateTimer);
  updateTimer = window.setInterval(checkForNewFeed, 5 * 60 * 1000);
}

function parseDate(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function safeWebUrl(value, required) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return required ? "" : "";
  }
}

function youtubeVideoId(value) {
  try {
    const url = new URL(value);
    if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname.toLowerCase())) return "";
    const queryId = url.searchParams.get("v");
    const pathId = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})\/?$/);
    const id = queryId || pathId && pathId[1] || "";
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "";
  } catch {
    return "";
  }
}

function normalizeVideoMetadata(raw, originalUrl) {
  if (String(raw && raw.contentType || "").toLowerCase() !== "video") {
    return { contentType: "article" };
  }

  const platform = String(raw.platform || "").toLowerCase();
  const sourceId = String(raw.sourceId || "").trim();
  const publisherId = String(raw.publisherId || "").trim();
  if (!sourceId || !publisherId) return null;

  if (platform === "youtube") {
    const videoId = String(raw.videoId || "").trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || youtubeVideoId(originalUrl) !== videoId) return null;
    return {
      contentType: "video",
      platform,
      sourceId,
      publisherId,
      sourceIds: Array.isArray(raw.sourceIds) ? raw.sourceIds.map(String).filter(Boolean) : [sourceId],
      publisherIds: Array.isArray(raw.publisherIds) ? raw.publisherIds.map(String).filter(Boolean) : [publisherId],
      publisherName: String(raw.publisherName || "").trim(),
      channelId: String(raw.channelId || ""),
      channelTitle: String(raw.channelTitle || ""),
      videoId,
      embedUrl: `https://www.youtube.com/embed/${videoId}`,
      mediaUrl: "",
      thumbnailUrl: safeWebUrl(raw.thumbnailUrl || raw.image, false)
    };
  }

  if (platform === "direct") {
    const mediaUrl = safeWebUrl(raw.mediaUrl, false);
    if (!mediaUrl || !/\.mp4$|\.webm$/i.test(new URL(mediaUrl).pathname)) return null;
    return {
      contentType: "video",
      platform,
      sourceId,
      publisherId,
      sourceIds: Array.isArray(raw.sourceIds) ? raw.sourceIds.map(String).filter(Boolean) : [sourceId],
      publisherIds: Array.isArray(raw.publisherIds) ? raw.publisherIds.map(String).filter(Boolean) : [publisherId],
      publisherName: String(raw.publisherName || "").trim(),
      channelId: "",
      channelTitle: "",
      videoId: "",
      embedUrl: "",
      mediaUrl,
      thumbnailUrl: safeWebUrl(raw.thumbnailUrl || raw.image, false)
    };
  }

  return null;
}

function setStatus(status) {
  lastStatus = status;
  window.dispatchEvent(new CustomEvent("lumesys-feed-updated", { detail: { ...status } }));
  return status;
}

function freshnessMessage(generatedAt, now) {
  const minutes = Math.max(0, Math.floor((now - parseDate(generatedAt)) / 60000));
  if (minutes < 1) return "Flux mis à jour à l’instant";
  if (minutes < 60) return `Flux mis à jour il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Flux mis à jour il y a ${hours} h`;
  return "Flux non à jour";
}

function normalizeFeed(payload, source, now) {
  const generatedAtMs = parseDate(payload && payload.generatedAt);
  if (!generatedAtMs) throw new Error("Le flux ne contient pas de date de génération valide.");
  if (now - generatedAtMs > MAX_FEED_AGE_MS) {
    const error = new Error(`Flux non à jour (généré le ${new Date(generatedAtMs).toLocaleString()}).`);
    error.code = "STALE_FEED";
    error.generatedAt = new Date(generatedAtMs).toISOString();
    throw error;
  }
  if (generatedAtMs > now + MAX_FUTURE_SKEW_MS) {
    throw new Error("La date de génération du flux est dans le futur.");
  }
  if (!Array.isArray(payload.articles)) throw new Error("Le flux JSON ne contient pas de liste d’articles.");

  const seen = new Set();
  const articles = payload.articles.flatMap((raw) => {
    const title = String(raw && raw.title || "").trim();
    const sourceName = String(raw && raw.sourceName || "").trim();
    const sourceUrl = safeWebUrl(raw && raw.sourceUrl, true);
    const originalUrl = safeWebUrl(raw && (raw.url || raw.originalUrl), true);
    const publishedAtMs = parseDate(raw && raw.publishedAt);
    const collectedAtMs = parseDate(raw && raw.collectedAt);
    if (!title || !sourceName || !sourceUrl || !originalUrl || !publishedAtMs || !collectedAtMs) return [];
    if (publishedAtMs > now || now - publishedAtMs > MAX_FEED_AGE_MS) return [];
    const video = normalizeVideoMetadata(raw, originalUrl);
    if (!video) return [];

    const key = originalUrl.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    const summary = String(raw.summary || "").trim();
    return [{
      id: String(raw.id || key),
      title,
      source: sourceName,
      sourceName,
      sourceId: video.sourceId || String(raw.sourceId || ""),
      publisherId: video.publisherId || String(raw.publisherId || ""),
      publisherName: video.publisherName || String(raw.publisherName || ""),
      sourceIds: video.sourceIds || (raw.sourceId ? [String(raw.sourceId)] : []),
      publisherIds: video.publisherIds || (raw.publisherId ? [String(raw.publisherId)] : []),
      sourceUrl,
      language: String(raw.language || ""),
      category: String(raw.category || "Actualités"),
      topics: Array.isArray(raw.topics) ? raw.topics.map(String) : [],
      city: String(raw.city || ""),
      region: String(raw.region || ""),
      country: String(raw.country || ""),
      countryCode: String(raw.countryCode || ""),
      sourceCountry: String(raw.sourceCountry || ""),
      sourceRegion: String(raw.sourceRegion || ""),
      eventLocation: String(raw.eventLocation || ""),
      summary,
      description: summary,
      publishedAt: new Date(publishedAtMs).toISOString(),
      pubDate: new Date(publishedAtMs).toISOString(),
      collectedAt: new Date(collectedAtMs).toISOString(),
      image: safeWebUrl(raw.image, false),
      thumbnailUrl: video.thumbnailUrl || safeWebUrl(raw.image, false),
      contentType: video.contentType,
      platform: video.platform || "",
      channelId: video.channelId || "",
      channelTitle: video.channelTitle || "",
      videoId: video.videoId || "",
      embedUrl: video.embedUrl || "",
      mediaUrl: video.mediaUrl || "",
      alt: title,
      originalUrl,
      link: originalUrl,
      isStoredArticle: true
    }];
  });

  return {
    generatedAt: new Date(generatedAtMs).toISOString(),
    articleCount: articles.length,
    articles,
    source
  };
}

async function fetchFeed(url, source) {
  const requestUrl = new URL(url, window.location.href);
  requestUrl.searchParams.set("v", String(Date.now()));
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    source === "published" ? 8000 : 3000
  );
  try {
    const response = await fetch(requestUrl.href, {
      mode: "cors",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} depuis ${requestUrl.origin}.`);
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error(`Réponse JSON illisible depuis ${requestUrl.origin}: ${error.message}`);
    }

    return normalizeFeed(payload, source, Date.now());
  } finally {
    window.clearTimeout(timeout);
  }
}

async function fetchJsonWithFallback(primaryUrl, localUrl) {
  for (const candidate of [primaryUrl, localUrl]) {
    try {
      const url = new URL(candidate, window.location.href);
      url.searchParams.set("v", String(Date.now()));
      const response = await fetch(url.href, { mode: "cors", cache: "no-store", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`HTTP ${response.status} depuis ${url.origin}.`);
      return await response.json();
    } catch (error) {
      if (candidate === localUrl) throw error;
    }
  }
  throw new Error("Flux paginé indisponible.");
}

function describeError(error) {
  if (error && error.code === "STALE_FEED") return error.message;
  const message = String(error && error.message || error);
  if (/abort|timeout/i.test(message)) return "Le chargement du flux a dépassé le délai autorisé.";
  if (/failed to fetch|networkerror|cors/i.test(message)) {
    return "Flux publié inaccessible (réseau ou CORS).";
  }
  return message;
}

async function fetchFeedWithFallback(primaryUrl, primarySource, localUrl) {
  try {
    return await fetchFeed(primaryUrl, primarySource);
  } catch (primaryError) {
    try {
      return await fetchFeed(localUrl, "local");
    } catch (localError) {
      throw primaryError.code === "STALE_FEED" ? primaryError : localError;
    }
  }
}

export async function loadFeedIndex() {
  return fetchJsonWithFallback(FEED_INDEX_URL, LOCAL_FEED_INDEX_URL);
}

export async function loadFeedPage(page) {
  const pageFile = String(page && page.file || "").trim();
  if (!/^feed-p\d+\.json$/.test(pageFile)) throw new Error("Nom de page de flux invalide.");
  if (pageCache.has(pageFile)) return pageCache.get(pageFile);
  const publishedUrl = `https://ibrahim-djime.github.io/lumesys-feed/${pageFile}`;
  const localUrl = new URL(`../firebase/functions/publication/${pageFile}`, import.meta.url).href;
  const response = await fetchJsonWithFallback(publishedUrl, localUrl);
  if (!Array.isArray(response.articles)) throw new Error("Page de flux invalide.");
  pageCache.set(pageFile, response);
  return response;
}

export async function loadHomeFeed() {
  const now = Date.now();
  try {
    const result = await fetchFeedWithFallback(HOME_FEED_URL, "published", LOCAL_HOME_FEED_URL);
    setStatus({
      state: "fresh",
      generatedAt: result.generatedAt,
      source: result.source,
      message: freshnessMessage(result.generatedAt, now),
      articleCount: result.articleCount
    });
    startFeedUpdateChecks(result.generatedAt);
    return result.articles;
  } catch (error) {
    setStatus({
      state: error.code === "STALE_FEED" ? "stale" : "unavailable",
      generatedAt: error.generatedAt || "",
      source: "",
      message: describeError(error),
      articleCount: 0
    });
    throw error;
  }
}

export async function loadInformationFeed() {
  const now = Date.now();
  let remoteError;
  try {
    const result = await fetchFeed(FEED_URL, "published");
    const message = freshnessMessage(result.generatedAt, now);
    setStatus({
      state: "fresh",
      generatedAt: result.generatedAt,
      source: result.source,
      message,
      articleCount: result.articleCount
    });
    startFeedUpdateChecks(result.generatedAt);
    return result.articles;
  } catch (error) {
    remoteError = error;
  }

  try {
    const result = await fetchFeed(LOCAL_FEED_URL, "local");
    const message = `Copie locale : ${freshnessMessage(result.generatedAt, Date.now())}. Flux publié indisponible (${describeError(remoteError)}).`;
    setStatus({
      state: "fresh",
      generatedAt: result.generatedAt,
      source: result.source,
      message,
      articleCount: result.articleCount
    });
    return result.articles;
  } catch (localError) {
    const staleError = [remoteError, localError].find((error) => error && error.code === "STALE_FEED");
    const message = staleError
      ? describeError(staleError)
      : `Flux d’actualités inaccessible : ${describeError(remoteError)} Aucune copie locale récente disponible (${describeError(localError)}).`;
    setStatus({
      state: staleError ? "stale" : "unavailable",
      generatedAt: staleError && staleError.generatedAt || "",
      source: "",
      message,
      articleCount: 0
    });
    throw new Error(message);
  }
}

export function getInformationFeedStatus() {
  return { ...lastStatus };
}

if (typeof window !== "undefined") {
  window.LumesysFeed = {
    loadInformationFeed,
    loadHomeFeed,
    loadFeedIndex,
    loadFeedPage,
    getStatus: getInformationFeedStatus
  };
}
