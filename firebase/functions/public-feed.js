"use strict";

const { classifySourceFailure } = require("./source-catalog");
const { normalizeUrl } = require("./feed-utils");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ARTICLES = 500;
const MAX_ARTICLES_PER_SOURCE = 4;
const MAX_FEED_BYTES = 1000000;

function text(value, maxLength) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function isoDate(value) {
  const date = value instanceof Date ? value : new Date(value || "");
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function webUrl(value, maxLength) {
  try {
    const url = new URL(String(value || ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.href.slice(0, maxLength);
  } catch {
    return "";
  }
}

function toPublicArticle(article) {
  const title = text(article.title, 220);
  const sourceName = text(article.sourceName || article.source, 120);
  const sourceUrl = webUrl(article.sourceUrl, 500);
  const originalUrl = webUrl(article.originalUrl || article.link, 2048);
  const publishedAt = isoDate(article.publishedAt);
  const collectedAt = isoDate(article.collectedAt);
  if (!title || !sourceName || !sourceUrl || !originalUrl || !publishedAt || !collectedAt) return null;

  let url;
  try {
    url = normalizeurl(originalUrl);
  } catch {
    return null;
  }

  const summary = text(article.summary || article.description || article.content, 320);
  return {
    id: text(article.id, 80),
    title,
    summary,
    image: webUrl(article.image, 1000),
    url,
    sourceName,
    sourceUrl,
    publishedAt,
    collectedAt,
    country: text(article.eventCountry || article.country, 100),
    region: text(article.eventRegion || article.region, 100),
    city: text(article.eventCity || article.city, 100),
    countryCode: text(article.countryCode || article.eventCountryCode, 8),
    category: text(article.category, 80) || "Actualités",
    language: text(article.language, 8),
    sourceCountry: text(article.publisherCountry || article.sourceCountry, 100),
    sourceRegion: text(article.publisherRegion || article.sourceRegion, 100),
    eventLocation: text(article.eventLocation, 200),
    topics: Array.isArray(article.topics) ? article.topics.map((topic) => text(topic, 80)).filter(Boolean).slice(0, 12) : []
  };
}

function sourceKey(article) {
  return text(article.sourceId || article.sourceName, 160).toLowerCase() || "unknown";
}

function geographyKey(article) {
  return text(article.country || article.region || article.sourceCountry, 100).toLowerCase() || "unknown";
}

function selectDiverseArticles(
  articles,
  maxArticles = MAX_ARTICLES,
  maxPerSource = MAX_ARTICLES_PER_SOURCE,
  nowMs = Date.now()
) {
  const remaining = articles.slice();
  const selected = [];
  const sourceCounts = new Map();
  const geographyCounts = new Map();

  while (remaining.length && selected.length < maxArticles) {
    let bestIndex = -1;
    let bestScore = Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const article = remaining[index];
      const source = sourceKey(article);
      if ((sourceCounts.get(source) || 0) >= maxPerSource) continue;
      const geography = geographyKey(article);
      const age = Math.max(0, nowMs - Date.parse(article.publishedAt));
      const score = (geographyCounts.get(geography) || 0) * 10 +
        (sourceCounts.get(source) || 0) * 4 +
        age / DAY_MS;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    if (bestIndex < 0) break;
    const [article] = remaining.splice(bestIndex, 1);
    selected.push(article);
    const source = sourceKey(article);
    const geography = geographyKey(article);
    sourceCounts.set(source, (sourceCounts.get(source) || 0) + 1);
    geographyCounts.set(geography, (geographyCounts.get(geography) || 0) + 1);
  }

  return selected;
}

function countBreakdown(articles, key) {
  const counts = {};
  articles.forEach((article) => {
    const value = text(article[key], 100) || "Non précisé";
    counts[value] = (counts[value] || 0) + 1;
  });
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
}

function buildSourcesStatus(sources, collection, generatedAt) {
  const records = sources.map((source) => {
    const result = collection.sourceResults.get(source.url);
    const outcome = result && result.status === "fulfilled" ? result.value : null;
    const failure = result && result.status === "rejected" ? result.reason : null;
    const rejectedByReason = outcome ? outcome.rejectedByReason : {};
    const hadItemsWithoutDates = outcome && outcome.itemsAvailable > 0 && !outcome.articles.length &&
      Object.keys(rejectedByReason).some((reason) => /publication_date/.test(reason));
    return {
      name: source.name,
      website: source.website,
      feedUrl: source.feedUrl || "",
      country: source.country || "",
      region: source.region || "",
      status: failure
        ? "failed"
        : outcome && outcome.articles.length
          ? "success_with_articles"
          : "success_without_articles",
      failureCategory: failure
        ? classifySourceFailure(failure)
        : hadItemsWithoutDates
          ? "no_usable_publication_date"
          : "",
      error: failure ? text(failure.message || failure, 300) : "",
      itemsAvailable: outcome ? outcome.itemsAvailable : 0,
      itemsProcessed: outcome ? outcome.itemsProcessed : 0,
      articlesAccepted: outcome ? outcome.articles.length : 0,
      rejectedByReason
    };
  });
  const counts = records.reduce((result, source) => {
    result[source.status] += 1;
    return result;
  }, { success_with_articles: 0, success_without_articles: 0, failed: 0 });

  return {
    version: 1,
    generatedAt,
    sourcesPlanned: sources.length,
    sourcesConsulted: sources.length,
    ...counts,
    sources: records
  };
}

function buildPublicFeed(collection, sources, now = new Date(), options = {}) {
  const generatedAt = now.toISOString();
  const nowMs = now.getTime();
  const cutoff = nowMs - DAY_MS;
  const rejectionCounts = {};
  const unique = new Map();

  collection.articles.forEach((article) => {
    const publicArticle = toPublicArticle(article);
    if (!publicArticle) {
      rejectionCounts.invalid_or_incomplete_article = (rejectionCounts.invalid_or_incomplete_article || 0) + 1;
      return;
    }
    const publishedAt = Date.parse(publicArticle.publishedAt);
    if (publishedAt > nowMs) {
      rejectionCounts.future_publication_date = (rejectionCounts.future_publication_date || 0) + 1;
      return;
    }
    if (publishedAt < cutoff) {
      rejectionCounts.outside_24_hour_window = (rejectionCounts.outside_24_hour_window || 0) + 1;
      return;
    }
    if (unique.has(publicArticle.url)) {
      rejectionCounts.duplicate_url = (rejectionCounts.duplicate_url || 0) + 1;
      return;
    }
    unique.set(publicArticle.url, {
      ...publicArticle,
      id: publicArticle.id || publicArticle.url,
      sourceId: article.sourceId || ""
    });
  });

  const recentArticles = Array.from(unique.values())
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const selected = selectDiverseArticles(
    recentArticles,
    options.maxArticles || MAX_ARTICLES,
    options.maxArticlesPerSource || MAX_ARTICLES_PER_SOURCE,
    nowMs
  );
  const selectedBeforeSizeLimit = selected.length;
  const articleCountsBySource = countBreakdown(selected, "sourceName");
  let feed = {
    version: 1,
    generatedAt,
    articleCount: selected.length,
    articles: selected.map(({ sourceId, ...article }) => article)
  };
  let feedJson = JSON.stringify(feed);
  const maxBytes = options.maxBytes || MAX_FEED_BYTES;
  if (Buffer.byteLength(feedJson, "utf8") > maxBytes) {
    feed.articles = feed.articles.map((article) => ({
      ...article,
      summary: article.summary.slice(0, 160)
    }));
    feedJson = JSON.stringify(feed);
  }
  while (Buffer.byteLength(feedJson, "utf8") > maxBytes && feed.articles.length) {
    feed.articles.pop();
    feed.articleCount = feed.articles.length;
    feedJson = JSON.stringify(feed);
  }

  const sourcesStatus = buildSourcesStatus(sources, collection, generatedAt);
  return {
    feed,
    feedJson,
    feedBytes: Buffer.byteLength(feedJson, "utf8"),
    sourcesStatus,
    report: {
      generatedAt,
      sourcesPlanned: sources.length,
      sourcesConsulted: sources.length,
      sourcesSucceededWithArticles: sourcesStatus.success_with_articles,
      sourcesSucceededWithoutArticles: sourcesStatus.success_without_articles,
      sourcesFailed: sourcesStatus.failed,
      articlesAccepted: collection.articlesAccepted,
      duplicateArticles: collection.duplicateArticles,
      articlesRejectedBeforeWindow: collection.articlesRejected,
      rejectedBySourceItemReason: collection.rejectedByReason,
      rejectionCounts,
      recentArticlesAvailable: recentArticles.length,
      articlesRetained: feed.articleCount,
      droppedBySelection: Math.max(0, recentArticles.length - selectedBeforeSizeLimit),
      droppedForFileSize: Math.max(0, selectedBeforeSizeLimit - feed.articleCount),
      articlesBySource: articleCountsBySource,
      articlesByCountry: countBreakdown(selected, "country"),
      feedBytes: Buffer.byteLength(feedJson, "utf8")
    }
  };
}

function buildHomeFeed(feedPayload, now = new Date(), options = {}) {
  const cutoff = now.getTime() - DAY_MS;
  const articles = Array.isArray(feedPayload.articles) ? feedPayload.articles.filter((article) => {
    const publishedAt = Date.parse(article.publishedAt);
    return Number.isFinite(publishedAt) && publishedAt >= cutoff && publishedAt <= now.getTime();
  }) : [];
  const selected = selectDiverseArticles(
    articles,
    options.maxArticles || 80,
    options.maxArticlesPerSource || 3,
    now.getTime()
  );
  const payload = {
    version: 1,
    generatedAt: now.toISOString(),
    articleCount: selected.length,
    articles: selected
  };
  return {
    payload,
    json: JSON.stringify(payload)
  };
}

module.exports = {
  MAX_ARTICLES,
  MAX_ARTICLES_PER_SOURCE,
  MAX_FEED_BYTES,
  buildPublicFeed,
  buildHomeFeed,
  buildSourcesStatus,
  selectDiverseArticles,
  toPublicArticle
};
