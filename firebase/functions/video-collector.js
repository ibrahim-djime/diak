"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Parser = require("rss-parser");
const { mapSettledWithConcurrency } = require("./source-catalog");
const {
  articleCategory,
  normalizeUrl,
  parsePublicationDate,
  stableId,
  stablePublisherId
} = require("./feed-utils");

const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const REQUEST_TIMEOUT_MS = 15000;
const COLLECT_CONCURRENCY = 6;

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function loadVideoSources(catalogPath = path.join(__dirname, "info_video_sources_seed.json")) {
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  if (!catalog || catalog.version !== 1 || !Array.isArray(catalog.sources)) {
    throw new Error("Le catalogue vidéo doit contenir une liste sources de version 1.");
  }

  return catalog.sources.map((candidate) => {
    const sourceUrl = String(candidate.sourceUrl || "").trim();
    const sourceName = String(candidate.sourceName || candidate.publisherName || "").trim();
    const url = new URL(sourceUrl);
    if (!sourceName || !["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname.toLowerCase())) {
      throw new Error(`Source YouTube invalide dans le catalogue : ${sourceName || sourceUrl || "(sans nom)"}`);
    }

    return {
      ...candidate,
      sourceId: String(candidate.sourceId || stableId(normalizeUrl(sourceUrl)).slice(0, 40)),
      publisherId: String(candidate.publisherId || stablePublisherId(candidate.publisherName || sourceName)),
      name: sourceName,
      sourceName,
      url: sourceUrl,
      website: String(candidate.websiteUrl || sourceUrl),
      feedUrl: "",
      category: "Actualités",
      language: String(candidate.language || "")
    };
  });
}

function parseYouTubeSourceUrl(value) {
  const url = new URL(value);
  if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname.toLowerCase())) {
    throw new Error("La source vidéo n’est pas une URL YouTube.");
  }

  const channelMatch = url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{22})(?:\/(?:videos|streams|shorts|featured))?\/?$/);
  if (channelMatch) return { type: "channel_id", value: channelMatch[1] };

  const userMatch = url.pathname.match(/^\/user\/([A-Za-z0-9._-]+)(?:\/(?:videos|streams|shorts|featured))?\/?$/);
  if (userMatch) return { type: "user", value: userMatch[1] };

  const handleMatch = url.pathname.match(/^\/@([A-Za-z0-9._-]+)(?:\/(?:videos|streams|shorts|featured))?\/?$/);
  if (handleMatch) return { type: "resolve", value: handleMatch[1] };

  const customMatch = url.pathname.match(/^\/c\/([A-Za-z0-9._-]+)(?:\/(?:videos|streams|shorts|featured))?\/?$/);
  if (customMatch) return { type: "resolve", value: customMatch[1] };

  const legacyMatch = url.pathname.match(/^\/([A-Za-z0-9._-]+)(?:\/(?:videos|streams|shorts|featured))?\/?$/);
  if (legacyMatch && !["feed", "watch", "playlist", "results", "shorts"].includes(legacyMatch[1].toLowerCase())) {
    return { type: "resolve", value: legacyMatch[1] };
  }

  throw new Error(`Format d’URL de chaîne YouTube non reconnu : ${url.pathname}`);
}

function channelIdFromHtml(html) {
  const text = String(html || "");
  const patterns = [
    /\/channel\/(UC[A-Za-z0-9_-]{22})/i,
    /"(?:channelId|externalId)"\s*:\s*"(UC[A-Za-z0-9_-]{22})"/i,
    /itemprop=["']channelId["'][^>]*content=["'](UC[A-Za-z0-9_-]{22})["']/i,
    /content=["'](UC[A-Za-z0-9_-]{22})["'][^>]*itemprop=["']channelId["']/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1];
  }
  return "";
}

function userNameFromUrl(value) {
  try {
    const match = new URL(value).pathname.match(/^\/user\/([A-Za-z0-9._-]+)\/?/);
    return match ? match[1] : "";
  } catch {
    return "";
  }
}

function channelIdFromFeedXml(xml) {
  const match = String(xml || "").match(/\/channel\/(UC[A-Za-z0-9_-]{22})/i);
  return match ? match[1] : "";
}

async function fetchText(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      "User-Agent": "Lumesys-VideoCollector/1.0",
      "Accept": "application/atom+xml, application/xml, text/xml, text/html"
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} pour ${response.url || url}`);
  return {
    url: response.url || url,
    text: await response.text()
  };
}

async function resolveFeedTarget(source, fetchImpl = fetch) {
  const initial = parseYouTubeSourceUrl(source.url);
  if (initial.type !== "resolve") return initial;

  const page = await fetchText(source.url, fetchImpl);
  const redirected = parseYouTubeSourceUrl(page.url);
  if (redirected.type !== "resolve") return redirected;

  const channelId = channelIdFromHtml(page.text);
  if (channelId) return { type: "channel_id", value: channelId };

  const userName = userNameFromUrl(page.url) || userNameFromUrl(page.text);
  if (userName) return { type: "user", value: userName };

  throw new Error(`Impossible de résoudre l’identifiant de chaîne YouTube pour ${source.name}.`);
}

function buildFeedUrl(target) {
  const url = new URL("https://www.youtube.com/feeds/videos.xml");
  if (target.type === "channel_id") {
    if (!CHANNEL_ID_PATTERN.test(target.value)) throw new Error("Identifiant de chaîne YouTube invalide.");
    url.searchParams.set("channel_id", target.value);
  } else if (target.type === "user") {
    url.searchParams.set("user", target.value);
  } else {
    throw new Error("Type de flux YouTube non pris en charge.");
  }
  return url.href;
}

function parserForYouTube() {
  return new Parser({
    timeout: REQUEST_TIMEOUT_MS,
    customFields: {
      feed: [["yt:channelId", "youtubeChannelId"]],
      item: [
        ["yt:videoId", "videoId"],
        ["yt:channelId", "channelId"],
        ["media:group", "mediaGroup", { keepArray: false }]
      ]
    }
  });
}

function youtubeThumbnail(item) {
  const raw = item.mediaGroup && item.mediaGroup["media:thumbnail"];
  const thumbnail = Array.isArray(raw) ? raw[0] : raw;
  const value = thumbnail && thumbnail.$ && thumbnail.$.url;
  try {
    const url = new URL(String(value || ""));
    if (url.protocol === "https:" && /(^|\.)ytimg\.com$/i.test(url.hostname)) return url.href;
  } catch {
    return "";
  }
  return "";
}

function youtubeDescription(item) {
  const raw = item.mediaGroup && item.mediaGroup["media:description"];
  return cleanText(Array.isArray(raw) ? raw[0] : raw, 5000);
}

function parseVideoItem(source, item, channelId, channelTitle, now) {
  const videoId = String(item.videoId || String(item.id || "").replace(/^yt:video:/, "")).trim();
  if (!VIDEO_ID_PATTERN.test(videoId)) return { reason: "invalid_video_id" };

  const title = cleanText(item.title, 220);
  if (!title) return { reason: "missing_title" };

  const publishedAt = parsePublicationDate(item.isoDate || item.pubDate, now);
  if (!publishedAt) return { reason: "invalid_publication_date" };

  const itemChannelId = String(item.channelId || channelId);
  if (itemChannelId !== channelId) return { reason: "channel_id_mismatch" };

  const thumbnailUrl = youtubeThumbnail(item);
  if (!thumbnailUrl) return { reason: "missing_thumbnail" };

  const originalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const sourceUrl = `https://www.youtube.com/channel/${channelId}`;
  const publisherName = cleanText(source.publisherName || source.name, 120);
  const description = youtubeDescription(item);
  const category = articleCategory({
    title,
    description,
    categories: Array.isArray(source.categories) ? source.categories : []
  });

  return {
    article: {
      id: stableId(`youtube:${videoId}`),
      title,
      summary: description,
      description,
      image: thumbnailUrl,
      thumbnailUrl,
      url: originalUrl,
      originalUrl,
      link: originalUrl,
      sourceName: cleanText(channelTitle || item.author, 120) || publisherName,
      sourceUrl,
      sourceId: source.sourceId,
      publisherId: source.publisherId || stablePublisherId(publisherName),
      publisherName,
      publisherCountry: cleanText(source.publisherCountry, 100),
      sourceCountry: cleanText(source.publisherCountry, 100),
      publishedAt: publishedAt.toISOString(),
      collectedAt: new Date(now).toISOString(),
      category,
      topics: category === "Actualités" ? [] : [category],
      language: source.language || "",
      contentType: "video",
      platform: "youtube",
      channelId,
      channelTitle: cleanText(channelTitle || item.author, 120),
      videoId,
      embedUrl: `https://www.youtube.com/embed/${videoId}`
    }
  };
}

async function collectYouTubeSource(source, fetchImpl = fetch, now = Date.now()) {
  const target = await resolveFeedTarget(source, fetchImpl);
  const feedUrl = buildFeedUrl(target);
  const response = await fetchText(feedUrl, fetchImpl);
  const feed = await parserForYouTube().parseString(response.text);
  const items = Array.isArray(feed.items) ? feed.items : [];
  const channelId = items.map((item) => String(item.channelId || "")).find((value) => CHANNEL_ID_PATTERN.test(value)) ||
    channelIdFromFeedXml(response.text) ||
    (target.type === "channel_id" ? target.value : "");

  if (!channelId) throw new Error(`Le flux YouTube de ${source.name} ne fournit pas d’identifiant de chaîne.`);
  if (target.type === "channel_id" && channelId !== target.value) {
    throw new Error(`L’identifiant du flux YouTube ne correspond pas à la chaîne demandée pour ${source.name}.`);
  }

  const channelTitle = cleanText(feed.title, 120);
  const rejectedByReason = {};
  const articles = [];
  items.forEach((item) => {
    const result = parseVideoItem(source, item, channelId, channelTitle, now);
    if (result.article) {
      articles.push(result.article);
      return;
    }
    rejectedByReason[result.reason] = (rejectedByReason[result.reason] || 0) + 1;
  });

  return {
    feedUrl,
    channelId,
    channelTitle,
    itemsAvailable: items.length,
    itemsProcessed: items.length,
    articlesAccepted: articles.length,
    articles,
    rejectedByReason
  };
}

async function collectVideoSources(sources, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || Date.now();
  const concurrency = options.concurrency || COLLECT_CONCURRENCY;
  const settled = await mapSettledWithConcurrency(
    sources,
    (source) => collectYouTubeSource(source, fetchImpl, now),
    concurrency
  );
  const sourceResults = new Map();
  const channelSources = new Map();
  const videos = new Map();
  const failures = [];
  let itemsAvailable = 0;
  let itemsProcessed = 0;
  let articlesAccepted = 0;
  let sourcesWithArticles = 0;
  let duplicateSources = 0;
  const rejectedByReason = {};

  settled.forEach((result, index) => {
    const source = sources[index];
    if (result.status === "rejected") {
      sourceResults.set(source.url, result);
      failures.push({
        sourceId: source.sourceId,
        name: source.name,
        error: String(result.reason && result.reason.message || result.reason).slice(0, 300)
      });
      return;
    }

    const outcome = result.value;
    itemsAvailable += outcome.itemsAvailable;
    itemsProcessed += outcome.itemsProcessed;
    articlesAccepted += outcome.articlesAccepted;
    Object.entries(outcome.rejectedByReason).forEach(([reason, count]) => {
      rejectedByReason[reason] = (rejectedByReason[reason] || 0) + count;
    });

    const duplicateSourceId = channelSources.get(outcome.channelId);
    if (duplicateSourceId) {
      duplicateSources += 1;
      sourceResults.set(source.url, {
        status: "fulfilled",
        value: { ...outcome, articles: [], duplicateSourceId }
      });
      outcome.articles.forEach((article) => {
        const existing = videos.get(article.videoId);
        if (!existing) return;
        existing.sourceIds = Array.from(new Set([...(existing.sourceIds || [existing.sourceId]), article.sourceId]));
        existing.publisherIds = Array.from(new Set([...(existing.publisherIds || [existing.publisherId]), article.publisherId]));
      });
      return;
    }
    if (outcome.articles.length) sourcesWithArticles += 1;
    channelSources.set(outcome.channelId, source.sourceId);
    sourceResults.set(source.url, result);

    outcome.articles.forEach((article) => {
      const existing = videos.get(article.videoId);
      if (existing) {
        existing.sourceIds = Array.from(new Set([...(existing.sourceIds || [existing.sourceId]), article.sourceId]));
        existing.publisherIds = Array.from(new Set([...(existing.publisherIds || [existing.publisherId]), article.publisherId]));
        return;
      }
      videos.set(article.videoId, { ...article });
    });
  });

  const articles = Array.from(videos.values());
  return {
    sources,
    articles,
    sourceResults,
    failures,
    sourcesPlanned: sources.length,
    sourcesSucceeded: sources.length - failures.length,
    sourcesFailed: failures.length,
    sourcesWithArticles,
    sourcesWithoutArticles: sources.length - failures.length - duplicateSources - sourcesWithArticles,
    uniqueChannels: channelSources.size,
    duplicateSources,
    itemsAvailable,
    itemsProcessed,
    articlesAccepted,
    duplicateVideos: articlesAccepted - articles.length,
    rejectedByReason
  };
}

module.exports = {
  buildFeedUrl,
  channelIdFromHtml,
  collectVideoSources,
  collectYouTubeSource,
  loadVideoSources,
  parseYouTubeSourceUrl,
  stableVideoId: (videoId) => stableId(`youtube:${videoId}`)
};
