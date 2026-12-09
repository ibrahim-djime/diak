"use strict";

const { classifySourceFailure } = require("./source-catalog");
const { normalizeUrl, stableId, stablePublisherId } = require("./feed-utils");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ARTICLES = 0;
const MAX_ARTICLES_PER_SOURCE = 4;
const MAX_FEED_BYTES = 1000000;

function text(value, maxLength) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

const AFRICA_WEST_CODES = new Set(["BJ","BF","CV","CI","GM","GH","GN","GW","LR","ML","MR","NE","NG","SN","SL","TG"]);
const AFRICA_CENTRAL_CODES = new Set(["CM","CF","TD","CG","CD","GQ","GA","ST"]);
const AFRICA_EAST_CODES = new Set(["BI","KM","DJ","ER","ET","KE","MG","MW","MU","MZ","RW","SC","SO","SS","TZ","UG","ZM","ZW"]);
const AFRICA_NORTH_CODES = new Set(["DZ","EG","LY","MA","SD","TN"]);
const AFRICA_SOUTH_CODES = new Set(["AO","BW","LS","NA","ZA","SZ"]);

function geographyTaxonomy(article) {
  const code = String(article.eventCountryCode || article.countryCode || "").trim().toUpperCase();
  let subregion = "";
  if (AFRICA_WEST_CODES.has(code)) subregion = "Afrique de l'Ouest";
  else if (AFRICA_CENTRAL_CODES.has(code)) subregion = "Afrique centrale";
  else if (AFRICA_EAST_CODES.has(code)) subregion = "Afrique de l'Est";
  else if (AFRICA_NORTH_CODES.has(code)) subregion = "Afrique du Nord";
  else if (AFRICA_SOUTH_CODES.has(code)) subregion = "Afrique australe";
  return {
    subregion,
    continent: code ? (subregion ? "Afrique" : "") : ""
  };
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

function publicVideoMetadata(article, originalUrl, sourceName) {
  if (String(article.contentType || "").toLowerCase() !== "video") return null;

  const platform = String(article.platform || "").toLowerCase();
  const sourceId = text(article.sourceId, 80);
  const publisherId = text(
    article.publisherId || stablePublisherId(article.publisherName || sourceName),
    80
  );
  const publisherName = text(article.publisherName || sourceName, 120);
  if (!sourceId || !publisherId) return null;

  if (platform === "youtube") {
    const videoId = text(article.videoId, 20) || youtubeVideoId(originalUrl);
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || youtubeVideoId(originalUrl) !== videoId) return null;
    return {
      contentType: "video",
      platform,
      sourceId,
      publisherId,
      publisherName,
      sourceIds: Array.isArray(article.sourceIds) ? article.sourceIds.map((id) => text(id, 80)).filter(Boolean) : [sourceId],
      publisherIds: Array.isArray(article.publisherIds) ? article.publisherIds.map((id) => text(id, 80)).filter(Boolean) : [publisherId],
      channelId: text(article.channelId, 40),
      channelTitle: text(article.channelTitle || sourceName, 120),
      videoId,
      embedUrl: `https://www.youtube.com/embed/${videoId}`,
      thumbnailUrl: webUrl(article.thumbnailUrl || article.image, 1000)
    };
  }

  if (platform === "direct") {
    const mediaUrl = webUrl(article.mediaUrl || article.videoUrl, 2048);
    if (!mediaUrl || !/\.mp4$|\.webm$/i.test(new URL(mediaUrl).pathname)) return null;
    return {
      contentType: "video",
      platform,
      sourceId,
      publisherId,
      publisherName,
      sourceIds: Array.isArray(article.sourceIds) ? article.sourceIds.map((id) => text(id, 80)).filter(Boolean) : [sourceId],
      publisherIds: Array.isArray(article.publisherIds) ? article.publisherIds.map((id) => text(id, 80)).filter(Boolean) : [publisherId],
      mediaUrl,
      thumbnailUrl: webUrl(article.thumbnailUrl || article.image, 1000)
    };
  }

  return null;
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
    url = normalizeUrl(originalUrl);
  } catch {
    return null;
  }

  const summary = text(article.summary || article.description || article.content, 320);
  const countryCode = text(article.eventCountryCode || article.countryCode, 8).toUpperCase();
  const taxonomyBase = {
    eventCountryCode: countryCode,
    countryCode,
    subregion: text(article.eventSubregion || article.subregion, 80),
    continent: text(article.eventContinent || article.continent, 80)
  };
  const taxonomy = geographyTaxonomy(taxonomyBase);
  const sourceId = text(article.sourceId, 80) ||
    stableId(normalizeUrl(sourceUrl)).slice(0, 40);
  const publisherId = text(
    article.publisherId || stablePublisherId(article.publisherName || sourceName),
    80
  );
  const video = publicVideoMetadata(article, url, sourceName);
  if (String(article.contentType || "").toLowerCase() === "video" && !video) return null;
  return {
    id: text(article.id, 80),
    title,
    summary,
    image: webUrl(article.image, 1000),
    url,
    sourceName,
    sourceUrl,
    sourceId,
    publisherId,
    publishedAt,
    collectedAt,
    country: text(article.eventCountry || article.country, 100),
    region: text(article.eventRegion || article.region, 100),
    city: text(article.eventCity || article.city, 100),
    countryCode,
    subregion: taxonomy.subregion,
    continent: taxonomy.continent,
    category: text(article.category, 80) || "Actualités",
    language: text(article.language, 8),
    sourceCountry: text(article.publisherCountry || article.sourceCountry, 100),
    sourceRegion: text(article.publisherRegion || article.sourceRegion, 100),
    eventLocation: text(article.eventLocation, 200),
    topics: Array.isArray(article.topics) ? article.topics.map((topic) => text(topic, 80)).filter(Boolean).slice(0, 12) : [],
    contentType: video ? "video" : "article",
    ...(video ? {
      publisherName: video.publisherName,
      platform: video.platform,
      sourceIds: video.sourceIds,
      publisherIds: video.publisherIds,
      channelId: video.channelId || "",
      channelTitle: video.channelTitle || "",
      videoId: video.videoId || "",
      embedUrl: video.embedUrl || "",
      mediaUrl: video.mediaUrl || "",
      thumbnailUrl: video.thumbnailUrl || ""
    } : {})
  };
}

function sourceKey(article) {
  return text(article.sourceId || article.sourceName, 160).toLowerCase() || "unknown";
}

function geographyKey(article) {
  return text(article.country || article.region || article.sourceCountry, 100).toLowerCase() || "unknown";
}

function storyTitleKey(article) {
  const title = text(article.title, 220)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return title && article.publisherId ? `${article.publisherId}:${title}` : "";
}

function selectDiverseArticles(
  articles,
  maxArticles = MAX_ARTICLES,
  maxPerSource = MAX_ARTICLES_PER_SOURCE,
  nowMs = Date.now()
) {
  const limit = maxArticles > 0 ? maxArticles : articles.length;
  const remaining = articles.slice();
  const selected = [];
  const sourceCounts = new Map();
  const geographyCounts = new Map();

  while (remaining.length && selected.length < limit) {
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

function isPlayableHomeVideo(article) {
  if (!article || String(article.contentType || "").toLowerCase() !== "video") return false;
  const metadata = publicVideoMetadata(
    article,
    article.url || article.originalUrl || article.link,
    article.sourceName || article.source
  );
  return Boolean(
    metadata &&
    metadata.platform === "youtube" &&
    metadata.videoId === String(article.videoId || "") &&
    metadata.thumbnailUrl
  );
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
      publisherName: source.publisherName || source.name,
      website: source.website,
      feedUrl: source.feedUrl || "",
      country: source.country || source.publisherCountry || "",
      region: source.region || source.publisherRegion || "",
      language: source.language || "",
      status: failure
        ? "failed"
        : outcome && outcome.duplicateSourceId
          ? "duplicate_source"
        : outcome && outcome.articles.length
          ? "success_with_articles"
          : "success_without_articles",
      failureCategory: failure
        ? classifySourceFailure(failure)
        : outcome && outcome.duplicateSourceId
          ? "duplicate_channel"
        : hadItemsWithoutDates
          ? "no_usable_publication_date"
          : "",
      error: failure ? text(failure.message || failure, 300) : "",
      sourceId: source.sourceId || "",
      publisherId: source.publisherId || "",
      sourceType: source.sourceType || "rss",
      contentType: Array.isArray(source.contentTypes) && source.contentTypes.includes("video") ? "video" : "article",
      platform: source.platform || "",
      candidateStatus: source.status || "",
      publisherCountryCode: source.publisherCountryCode || "",
      channelId: outcome && outcome.channelId || source.channelId || "",
      channelTitle: outcome && outcome.channelTitle || "",
      duplicateOf: outcome && outcome.duplicateSourceId || "",
      resolvedFeedUrl: outcome && outcome.feedUrl || source.feedUrl || "",
      itemsAvailable: outcome ? outcome.itemsAvailable : 0,
      itemsProcessed: outcome ? outcome.itemsProcessed : 0,
      articlesAccepted: outcome ? outcome.articles.length : 0,
      rejectedByReason
    };
  });
  const counts = records.reduce((result, source) => {
    if (source.status === "duplicate_source") {
      result.duplicateSources += 1;
      return result;
    }
    result[source.status] += 1;
    return result;
  }, { success_with_articles: 0, success_without_articles: 0, failed: 0, duplicateSources: 0 });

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
  const writtenStories = new Set();
  const videosByStory = new Map();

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
      const existing = unique.get(publicArticle.url);
      if (existing.contentType === "video" && publicArticle.contentType === "video") {
        existing.sourceIds = Array.from(new Set([...(existing.sourceIds || [existing.sourceId]), ...publicArticle.sourceIds]));
        existing.publisherIds = Array.from(new Set([...(existing.publisherIds || [existing.publisherId]), ...publicArticle.publisherIds]));
      } else if (existing.contentType === "video" && publicArticle.contentType === "article") {
        unique.set(publicArticle.url, {
          ...publicArticle,
          id: publicArticle.id || publicArticle.url,
          sourceId: publicArticle.sourceId
        });
        const storyKey = storyTitleKey(publicArticle);
        if (storyKey) {
          writtenStories.add(storyKey);
          videosByStory.delete(storyKey);
        }
      }
      rejectionCounts.duplicate_url = (rejectionCounts.duplicate_url || 0) + 1;
      return;
    }

    const storyKey = storyTitleKey(publicArticle);
    if (publicArticle.contentType === "video" && storyKey && writtenStories.has(storyKey)) {
      rejectionCounts.duplicate_written_video_title = (rejectionCounts.duplicate_written_video_title || 0) + 1;
      return;
    }
    if (publicArticle.contentType === "article" && storyKey) {
      const duplicateVideoUrl = videosByStory.get(storyKey);
      if (duplicateVideoUrl) {
        unique.delete(duplicateVideoUrl);
        videosByStory.delete(storyKey);
        rejectionCounts.duplicate_written_video_title = (rejectionCounts.duplicate_written_video_title || 0) + 1;
      }
      writtenStories.add(storyKey);
    } else if (publicArticle.contentType === "video" && storyKey) {
      videosByStory.set(storyKey, publicArticle.url);
    }

    unique.set(publicArticle.url, {
      ...publicArticle,
      id: publicArticle.id || publicArticle.url,
      sourceId: publicArticle.sourceId
    });
  });

  const recentArticles = Array.from(unique.values())
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const unlimited = !Object.prototype.hasOwnProperty.call(options, "maxArticles") ||
    options.maxArticles === 0;
  const selected = unlimited
    ? recentArticles
    : selectDiverseArticles(
      recentArticles,
      options.maxArticles,
      options.maxArticlesPerSource || MAX_ARTICLES_PER_SOURCE,
      nowMs
    );
  const articleCountsBySource = countBreakdown(selected, "sourceName");
  const feed = {
    version: 1,
    generatedAt,
    articleCount: selected.length,
    articles: selected
  };
  const feedJson = JSON.stringify(feed);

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
      sourcesDuplicateChannel: sourcesStatus.duplicateSources,
      sourcesFailed: sourcesStatus.failed,
      articlesAccepted: collection.articlesAccepted,
      duplicateArticles: collection.duplicateArticles,
      articlesRejectedBeforeWindow: collection.articlesRejected,
      rejectedBySourceItemReason: collection.rejectedByReason,
      rejectionCounts,
      recentArticlesAvailable: recentArticles.length,
      articlesRetained: feed.articleCount,
      droppedBySelection: Math.max(0, recentArticles.length - selected.length),
      droppedForFileSize: 0,
      articlesBySource: articleCountsBySource,
      articlesByCountry: countBreakdown(selected, "country"),
      articlesByContentType: countBreakdown(selected, "contentType"),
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
  const maxPerSource = options.maxArticlesPerSource || 3;
  const selected = selectDiverseArticles(
    articles,
    options.maxArticles || 80,
    maxPerSource,
    now.getTime()
  );
  if (!selected.some(isPlayableHomeVideo)) {
    const videos = articles.filter(isPlayableHomeVideo);
    const [video] = selectDiverseArticles(videos, 1, maxPerSource, now.getTime());
    if (video && selected.length) {
      const videoSource = sourceKey(video);
      const sameSourceIndex = selected.findIndex((article) => sourceKey(article) === videoSource);
      selected[sameSourceIndex >= 0 ? sameSourceIndex : selected.length - 1] = video;
    }
  }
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

function paginateArticles(articles, generatedAt, generationId, maxBytes = 250 * 1024) {
  const sorted = (Array.isArray(articles) ? articles : []).slice().sort(
    (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
  );
  const pages = [];
  let pageArticles = [];
  for (const article of sorted) {
    const candidate = [...pageArticles, article];
    const candidatePayload = {
      version: 1,
      generationId,
      generatedAt,
      page: pages.length + 1,
      articleCount: candidate.length,
      articles: candidate
    };
    if (pageArticles.length && Buffer.byteLength(JSON.stringify(candidatePayload), "utf8") > maxBytes) {
      pages.push(pageArticles);
      pageArticles = [article];
    } else {
      pageArticles = candidate;
    }
  }
  if (pageArticles.length) pages.push(pageArticles);
  return pages.map((items, index) => ({
    file: `feed-p${index + 1}.json`,
    page: index + 1,
    articleCount: items.length,
    bytes: Buffer.byteLength(JSON.stringify({
      version: 1,
      generationId,
      generatedAt,
      page: index + 1,
      articleCount: items.length,
      articles: items
    }), "utf8"),
    payload: {
      version: 1,
      generationId,
      generatedAt,
      page: index + 1,
      articleCount: items.length,
      articles: items
    }
  }));
}

function buildFeedIndex(feedPayload, homePayload, pageRecords, generationId) {
  const articles = Array.isArray(feedPayload.articles) ? feedPayload.articles : [];
  const countBy = (key) => countBreakdown(articles, key);
  return {
    version: 1,
    generationId,
    generatedAt: feedPayload.generatedAt,
    articleCount: articles.length,
    homeArticleCount: Array.isArray(homePayload.articles) ? homePayload.articles.length : 0,
    files: [
      { file: "feed.json", articleCount: articles.length },
      { file: "home-feed.json", articleCount: Array.isArray(homePayload.articles) ? homePayload.articles.length : 0 },
      ...pageRecords.map((page) => ({
        file: page.file,
        page: page.page,
        articleCount: page.articleCount,
        bytes: page.bytes
      }))
    ],
    pages: pageRecords.map((page) => ({
      file: page.file,
      page: page.page,
      articleCount: page.articleCount,
      bytes: page.bytes
    })),
    countries: countBy("country"),
    subregions: countBy("subregion"),
    categories: countBy("category"),
    contentTypes: countBy("contentType")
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
  toPublicArticle,
  youtubeVideoId,
  paginateArticles,
  buildFeedIndex
};
