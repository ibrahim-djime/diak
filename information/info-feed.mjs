const FEED_URL = "https://ibrahim-djime.github.io/lumesys-feed/feed.json";
const HOME_FEED_URL = "https://ibrahim-djime.github.io/lumesys-feed/home-feed.json";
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
  const url = new URL(HOME_FEED_URL, window.location.href);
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

    const key = originalUrl.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    const summary = String(raw.summary || "").trim();
    return [{
      id: String(raw.id || key),
      title,
      source: sourceName,
      sourceName,
      sourceId: String(raw.sourceId || ""),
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

    async function fetchFeedWithFallback(primaryUrl, primarySource, localUrl) {
      const primaryController = new AbortController();
      const primaryRequestUrl = new URL(primaryUrl, window.location.href);
      primaryRequestUrl.searchParams.set("v", String(Date.now()));
      const primaryTimeout = window.setTimeout(() => primaryController.abort(), 8000);
      const primaryPromise = fetch(primaryRequestUrl.href, {
        mode: "cors",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: primaryController.signal
      }).then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status} depuis ${primaryRequestUrl.origin}.`);
        return normalizeFeed(await response.json(), primarySource, Date.now());
      }).finally(() => {
        window.clearTimeout(primaryTimeout);
      });

      const localPromise = new Promise((resolve, reject) => {
        window.setTimeout(async () => {
          try {
            resolve(await fetchFeed(localUrl, "local"));
          } catch (error) {
            reject(error);
          }
        }, 250);
      });

      try {
        const result = await Promise.race([
          primaryPromise,
          localPromise
        ]);
        if (result.source !== "published") primaryController.abort();
        return result;
      } catch (error) {
        try {
          return await fetchFeed(localUrl, "local");
        } catch (localError) {
          throw error.code === "STALE_FEED" ? error : localError;
        }
      }
    }
    return normalizeFeed(payload, source, Date.now());
  } finally {
    window.clearTimeout(timeout);
  }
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
    getStatus: getInformationFeedStatus
  };
}
