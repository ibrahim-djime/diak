"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Parser = require("rss-parser");
const {
  articleCategory,
  articleEventLocation,
  articleImage,
  normalizeUrl,
  stableId
} = require("./feed-utils");
const { fetchSourceFeed, loadSources, mapSettledWithConcurrency } = require("./source-catalog");

const parser = new Parser({
  timeout: 15000,
  headers: { "User-Agent": "Lumesys-LocalNews/1.0" },
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: false }],
      ["media:thumbnail", "mediaThumbnail", { keepArray: false }],
      ["content:encoded", "contentEncoded", { keepArray: false }],
      ["dc:coverage", "dcCoverage"],
      ["georss:featureName", "geoFeatureName"],
      ["georss:point", "geoPoint"]
    ]
  }
});

function cleanText(value, maxLength = 5000) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function normalizeHeadline(value) {
  return cleanText(value, 300)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function containsNonFrenchScript(value) {
  return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\u0400-\u052f\u4e00-\u9fff]/i.test(String(value || ""));
}

function articleFromItem(source, item, today, now) {
  if (source.language !== "fr" || !item.title || containsNonFrenchScript(item.title)) return null;
  const date = new Date(item.isoDate || item.pubDate || "");
  if (Number.isNaN(date.getTime()) || date.getTime() > now.getTime()) return null;
  if (date.toISOString().slice(0, 10) !== today) return null;

  const originalUrl = item.link || item.guid;
  if (!originalUrl) return null;

  let canonicalUrl;
  try {
    canonicalUrl = normalizeurl(originalUrl);
  } catch {
    return null;
  }

  const description = cleanText(item.contentSnippet || item.content || item.description);
  return {
    id: stableId(canonicalUrl),
    title: cleanText(item.title, 220),
    source: source.name,
    sourceName: source.name,
    sourceUrl: source.website,
    publisherCountry: source.country,
    publisherRegion: source.region,
    category: articleCategory(item, source.category),
    language: "fr",
    description,
    summary: description,
    publishedAt: date.toISOString(),
    date: date.toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }),
    image: articleImage(item),
    ...(articleEventLocation(item) ? { eventLocation: articleEventLocation(item) } : {}),
    alt: cleanText(item.title, 220),
    originalUrl: canonicalUrl,
    link: canonicalUrl,
    isStoredArticle: true
  };
}

async function main() {
  const sources = loadSources();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const results = await mapSettledWithConcurrency(sources, async (source) => {
    const feed = await fetchSourceFeed(source, parser);
    return (feed.items || [])
      .map((item) => articleFromItem(source, item, today, now))
      .filter(Boolean);
  });

  const articlesByUrl = new Map();
  const failedSources = [];
  let successfulSources = 0;
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      failedSources.push({
        name: sources[index].name,
        error: String(result.reason && result.reason.message || result.reason).slice(0, 240)
      });
      return;
    }

    successfulSources += 1;
    result.value.forEach((article) => {
      if (!articlesByUrl.has(article.originalUrl)) {
        articlesByUrl.set(article.originalUrl, article);
      }
    });
  });

  const seenHeadlines = new Set();
  const articles = Array.from(articlesByUrl.values())
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .filter((article) => {
      const key = normalizeHeadline(article.title);
      if (!key || seenHeadlines.has(key)) return false;
      seenHeadlines.add(key);
      return true;
    })
    .slice(0, 1000);

  const output = {
    generatedAt: now.toISOString(),
    today,
    catalogSources: sources.length,
    successfulSources,
    failedSources,
    articles
  };
  const outputPath = path.join(__dirname, "..", "info-local-feed.json");
  const temporaryPath = `${outputPath}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(output, null, 2), "utf8");
  fs.renameSync(temporaryPath, outputPath);

  console.log(JSON.stringify({
    generatedAt: output.generatedAt,
    catalogSources: output.catalogSources,
    successfulSources,
    failedSources: failedSources.length,
    todaysFrenchArticles: articles.length,
    firstTwelve: articles.slice(0, 12).map(({ title, sourceName, publishedAt, originalUrl }) =>
      ({ title, sourceName, publishedAt, originalUrl }))
  }, null, 2));
  if (articles.length < 12) {
    console.warn(`Seulement ${articles.length} article(s) français daté(s) d’aujourd’hui ont été trouvés; aucun ancien article n’a été ajouté.`);
  }
}

main().catch((error) => {
  console.error("Échec de la génération du flux local:", error);
  process.exitCode = 1;
});
