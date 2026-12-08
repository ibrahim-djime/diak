"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CONCURRENCY = 30;

function loadSources(catalogPath = path.join(__dirname, "info_sources_seed.json")) {
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  return catalog.map((source) => {
    const name = String(source.name || "").trim();
    const website = String(source.website || "").trim();
    const declaredFeedUrl = String(source.rssUrl || source.atomUrl || "").trim();
    const isHttpUrl = (value) => {
      try {
        return ["http:", "https:"].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    };
    if (!name || !isHttpurl(website)) {
      throw new Error(`Nom ou URL de site invalide pour la source ${source.name || "(sans nom)"}`);
    }
    const feedUrl = isHttpurl(declaredFeedUrl) ? declaredFeedUrl : "";
    const url = feedUrl || website;
    const categories = Array.isArray(source.categories) ? source.categories : [];
    const isEducationSource = categories.some((category) =>
      String(category).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() === "education"
    );
    return {
      name,
      url,
      website,
      feedUrl,
      category: isEducationSource
        ? "Éducation"
        : "Actualités",
      language: source.languageCode === "fr" ? "fr"
        : source.languageCode === "ar" ? "ar"
        : "en",
      country: source.country || "",
      countryCode: source.countryCode || source.country || "",
      region: source.region || "",
      city: source.city || ""
    };
  });
}

function mapStoredSources(documents) {
  const seen = new Set();
  return documents.map((document) => {
    const data = typeof document.data === "function" ? document.data() : document;
    if (!data || data.isActive === false) return null;

    const feedUrl = String(data.feedUrl || data.rssUrl || "").trim();
    const url = feedUrl || String(data.url || data.website || "").trim();
    const website = String(data.website || data.siteUrl || url).trim();
    const name = String(data.name || data.sourceName || "").trim();
    if (!name || !url || !website || seen.has(url)) return null;

    try {
      if (!["http:", "https:"].includes(new URL(url).protocol) ||
          !["http:", "https:"].includes(new URL(website).protocol)) return null;
    } catch {
      return null;
    }

    const language = String(data.language || data.languageCode || "fr").toLowerCase();
    seen.add(url);
    return {
      name,
      url,
      website,
      feedUrl: feedUrl || (url !== website ? url : ""),
      category: String(data.category || "Actualités"),
      language: language.startsWith("fr") ? "fr" : language.startsWith("ar") ? "ar" : "en",
      country: String(data.country || data.publisherCountry || ""),
      region: String(data.region || data.publisherRegion || ""),
      countryCode: String(data.countryCode || data.publisherCountryCode || ""),
      city: String(data.city || data.publisherCity || "")
    };
  }).filter(Boolean);
}

function sourceHost(source) {
  try {
    return new URL(source.website || source.url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

async function loadSourcesFromFirestore(db, fallbackSources, logger = console) {
  const snapshot = await db.collection("info_sources").get();
  if (snapshot.empty) {
    logger.warn("La collection info_sources est vide; utilisation du catalogue embarqué.");
    return fallbackSources;
  }

  const storedSources = mapStoredSources(snapshot.docs);
  const storedByHost = new Map(storedSources.map((source) => [sourceHost(source), source]));
  const disabledHosts = new Set(snapshot.docs
    .map((document) => typeof document.data === "function" ? document.data() : document)
    .filter((data) => data && data.isActive === false)
    .map((data) => sourceHost(data))
    .filter(Boolean));
  const seedHosts = new Set(fallbackSources.map(sourceHost).filter(Boolean));
  const sources = [];
  const seenUrls = new Set();

  fallbackSources.forEach((seed) => {
    const host = sourceHost(seed);
    if (!host || disabledHosts.has(host)) return;
    const source = storedByHost.get(host) || seed;
    if (seenUrls.has(source.url)) return;
    seenUrls.add(source.url);
    sources.push(source);
  });
  storedSources.forEach((source) => {
    const host = sourceHost(source);
    if (!host || seedHosts.has(host) || disabledHosts.has(host) || seenUrls.has(source.url)) return;
    seenUrls.add(source.url);
    sources.push(source);
  });

  if (!sources.length) {
    throw new Error("La collection info_sources ne contient aucune source active avec un nom et une URL valides.");
  }
  return sources;
}

function readAttribute(attributes, name) {
  const match = attributes.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? match[1] || match[2] || match[3] || "" : "";
}

function discoverFeedUrls(html, websiteUrl) {
  const website = new URL(websiteUrl);
  const urls = [];
  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = match[1];
    const rel = readAttribute(attrs, "rel").toLowerCase().split(/\s+/);
    const type = readAttribute(attrs, "type").toLowerCase();
    const href = readAttribute(attrs, "href");
    if (!rel.includes("alternate") || !/(rss|atom)\+xml/.test(type) || !href) continue;

    try {
      const candidate = new URL(href, website);
      if (!["http:", "https:"].includes(candidate.protocol) || candidate.origin !== website.origin) continue;
      if (!urls.includes(candidate.href)) urls.push(candidate.href);
    } catch {
      continue;
    }
    if (urls.length === 2) break;
  }
  return urls;
}

function isFeedDocument(text) {
  return /<(?:[a-zA-Z0-9_-]+:)?(?:rss|feed|RDF)\b/i.test(text);
}

async function fetchSourceFeed(source, parser, fetchImpl = fetch) {
  const websiteUrl = source.website || source.url;
  const attempted = new Set();
  const errors = [];
  const sourceTimeout = AbortSignal.timeout(20000);

  async function fetchurl(url) {
    if (attempted.has(url)) return null;
    attempted.add(url);
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": "Lumesys-NewsCollector/1.0",
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html"
      },
      signal: sourceTimeout
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (isFeedDocument(text)) return parser.parseString(text);
    return { html: text };
  }

  const declaredFeedUrl = source.feedUrl || (source.url !== websiteUrl ? source.url : "");
  if (declaredFeedUrl) {
    try {
      const result = await fetchurl(declaredFeedUrl);
      if (result && !result.html) return result;
    } catch (error) {
      errors.push(`${declaredFeedUrl}: ${error.message}`);
    }
  }

  let homepage = null;
  try {
    homepage = await fetchurl(websiteUrl);
    if (homepage && !homepage.html) return homepage;
  } catch (error) {
    errors.push(`${websiteUrl}: ${error.message}`);
  }

  const discovered = homepage && homepage.html
    ? discoverFeedUrls(homepage.html, websiteUrl)
    : [];
  const website = new URL(websiteUrl);
  const candidates = [
    ...discovered,
    new URL("/feed/", website).href,
    new URL("/rss.xml", website).href
  ].slice(0, 2);

  for (const candidate of candidates) {
    try {
      const result = await fetchurl(candidate);
      if (result && !result.html) return result;
      errors.push(`${candidate}: réponse HTML, pas un flux RSS/Atom`);
    } catch (error) {
      errors.push(`${candidate}: ${error.message}`);
    }
  }

  throw new Error(`Aucun flux RSS/Atom trouvé pour ${source.name}. ${errors.join("; ")}`);
}

function classifySourceFailure(error) {
  const message = [
    error && error.name,
    error && error.code,
    error && error.message,
    error
  ].filter(Boolean).join(" ").toLowerCase();

  if (/timeout|timed out|etimedout|aborterror|aborted/.test(message)) return "timeout";
  if (/eai_again|enotfound|econnrefused|econnreset|dns|name or service not known|getaddrinfo/.test(message)) return "dns";
  if (/http 403|http 429|forbidden|captcha|cloudflare|blocked/.test(message)) return "blocked";
  if (/http 404|not found/.test(message)) return "not_found";
  if (/http \d{3}|status code \d{3}/.test(message)) return "http_error";
  if (/invalid xml|parse error|not a feed|rss\/atom|unexpected end|sax/.test(message)) return "invalid_feed";
  return "unknown_error";
}

async function mapSettledWithConcurrency(items, mapper, concurrency = CONCURRENCY) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(items.length, concurrency);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = { status: "fulfilled", value: await mapper(items[index], index) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }));
  return results;
}

module.exports = {
  discoverFeedUrls,
  classifySourceFailure,
  fetchSourceFeed,
  loadSources,
  loadSourcesFromFirestore,
  mapSettledWithConcurrency,
  mapStoredSources
};
