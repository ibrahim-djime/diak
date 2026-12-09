"use strict";

/**
 * LUMESYS — Collecteur RSS Automatique (GitHub Actions)
 * Planifié à :15 et :45 de chaque heure UTC (en alternance avec Cloudflare Workers).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Parser = require("rss-parser");
const {
  articleCategory,
  articleEventLocation,
  articleImage,
  extractEventLocation,
  articleRejectionReason,
  normalizeUrl,
  parsePublicationDate,
  stableId
} = require("./feed-utils");
const {
  fetchSourceFeed,
  loadSources,
  mapSettledWithConcurrency
} = require("./source-catalog");
const { buildPublicFeed, buildHomeFeed, paginateArticles, buildFeedIndex } = require("./public-feed");

const EXPECTED_PROJECT_ID = "lumina-analytics";
const PAGE_SIZE = 30;
const COLLECTOR_NAME = "GitHub Actions";
const COLLECTOR_SOURCE = "github-actions";
let firebaseServices = null;
let db = null;
let FieldValue = null;
let Timestamp = null;

const parser = new Parser({
  timeout: 15000,
  headers: { "User-Agent": "Lumesys-NewsCollector-GitHubActions/1.0" },
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: false }],
      ["media:thumbnail", "mediaThumbnail", { keepArray: false }],
      ["content:encoded", "contentEncoded", { keepArray: false }],
      ["dc:coverage", "dcCoverage"],
      ["georss:featureName", "geoFeatureName"],
      ["georss:point", "geoPoint"],
      ["eventCountry", "eventCountry"],
      ["eventRegion", "eventRegion"],
      ["eventCity", "eventCity"],
      ["eventCountryCode", "eventCountryCode"]
    ]
  }
});

const SEED_SOURCES = loadSources();

function initFirebase() {
  if (!firebaseServices) {
    firebaseServices = {
      app: require("firebase-admin/app"),
      firestore: require("firebase-admin/firestore")
    };
  }
  const { initializeApp, cert, getApps } = firebaseServices.app;
  const { FieldValue: firestoreFieldValue, Timestamp: firestoreTimestamp, getFirestore } = firebaseServices.firestore;
  FieldValue = firestoreFieldValue;
  Timestamp = firestoreTimestamp;
  if (getApps().length > 0) {
    db = getFirestore();
    return db;
  }

  let credential = null;
  const rawSecret = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GOOGLE_SERVICE_ACCOUNT;
  if (rawSecret) {
    try {
      const decoded = rawSecret.trim().startsWith("{")
        ? rawSecret
        : Buffer.from(rawSecret, "base64").toString("utf-8");
      const serviceAccount = JSON.parse(decoded);
      credential = cert(serviceAccount);
      console.log("✓ Authentification Firebase Admin via FIREBASE_SERVICE_ACCOUNT");
    } catch (err) {
      console.warn("⚠️ Impossible de décoder le secret de compte de service:", err.message);
    }
  }

  initializeApp(credential ? { credential, projectId: EXPECTED_PROJECT_ID } : { projectId: EXPECTED_PROJECT_ID });
  db = getFirestore();
  return db;
}

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sourceId(source) {
  return stableId(normalizeUrl(source.url)).slice(0, 40);
}

function articleFromItem(source, item, now = Date.now()) {
  if (articleRejectionReason(item, now)) return null;
  const originalUrl = item.link || item.guid;
  const title = cleanText(item.title, 220);
  const publishedAt = parsePublicationDate(item.isoDate || item.pubDate, now);
  if (!title || !originalUrl || !publishedAt) return null;

  let normalizedUrl;
  try {
    normalizedUrl = normalizeUrl(originalUrl);
  } catch (error) {
    return null;
  }

  const description = cleanText(item.contentSnippet || item.content || item.description, 5000);
  const extractedLocation = extractEventLocation(item);
  return {
    id: stableId(normalizedUrl),
    title,
    description,
    content: description,
    image: articleImage(item),
    sourceId: sourceId(source),
    sourceName: source.name,
    sourceUrl: source.website || source.url,
    originalUrl: normalizedUrl,
    link: normalizedUrl,
    sourceArticleId: cleanText(item.guid || item.id || normalizedUrl, 500),
    category: articleCategory(item, source.category),
    language: source.language,
    topics: Array.isArray(item.categories) ? item.categories.map((topic) => cleanText(topic, 100)) : [],
    ...(articleEventLocation(item) ? { eventLocation: articleEventLocation(item) } : {}),
    eventCountry: extractedLocation ? extractedLocation.country : cleanText(item.eventCountry || "", 100),
    eventRegion: extractedLocation ? extractedLocation.region : cleanText(item.eventRegion || "", 100),
    eventCity: extractedLocation ? extractedLocation.city : cleanText(item.eventCity || "", 100),
    eventCountryCode: extractedLocation ? extractedLocation.countryCode : cleanText(item.eventCountryCode || "", 8),
    eventLocationConfidence: extractedLocation ? extractedLocation.confidence : "unknown",
    verificationStatus: "pending",
    isActive: true,
    promotionCount: 0,
    lastPromotedAt: null,
    lastPromotedCycle: null,
    featuredAt: null,
    featuredCycleId: null,
    featuredRank: null,
    publishedAt: publishedAt.toISOString(),
    collectedAt: new Date(now).toISOString(),
    ...(source.city ? { publisherCity: source.city } : {}),
    ...(source.region ? { publisherRegion: source.region } : {}),
    ...(source.country ? { publisherCountry: source.country } : {}),
    ...(source.countryCode ? { publisherCountryCode: source.countryCode } : {}),
    ...(source.country ? { sourceCountry: source.country } : {}),
    ...(source.region ? { sourceRegion: source.region } : {})
  };
}

function collectSourceItems(source, items, now = Date.now()) {
  const articles = [];
  const rejectedByReason = {};

  items.forEach((item) => {
    const reason = articleRejectionReason(item, now);
    if (reason) {
      rejectedByReason[reason] = (rejectedByReason[reason] || 0) + 1;
      return;
    }

    const article = articleFromItem(source, item, now);
    if (article) {
      articles.push(article);
      return;
    }
    rejectedByReason.invalid_article = (rejectedByReason.invalid_article || 0) + 1;
  });

  return {
    itemsAvailable: items.length,
    itemsProcessed: items.length,
    itemsSkippedByLimit: 0,
    articles,
    rejectedByReason
  };
}

async function collectSource(source) {
  const feed = await fetchSourceFeed(source, parser);
  const items = Array.isArray(feed.items) ? feed.items : [];
  return collectSourceItems(source, items);
}

function summarizeCollection(sources, results) {
  const sourceResults = new Map();
  const failures = [];
  const rejectedByReason = {};
  const incomingArticles = [];
  let sourcesSucceeded = 0;
  let sourcesWithArticles = 0;
  let itemsAvailable = 0;
  let itemsProcessed = 0;
  let itemsSkippedByLimit = 0;

  results.forEach((result, index) => {
    const source = sources[index];
    sourceResults.set(source.url, result);
    if (result.status === "rejected") {
      failures.push({
        name: source.name,
        error: String(result.reason && result.reason.message || result.reason).slice(0, 240)
      });
      return;
    }

    const outcome = result.value;
    sourcesSucceeded += 1;
    if (outcome.articles.length) sourcesWithArticles += 1;
    itemsAvailable += outcome.itemsAvailable;
    itemsProcessed += outcome.itemsProcessed;
    itemsSkippedByLimit += outcome.itemsSkippedByLimit;
    incomingArticles.push(...outcome.articles);
    Object.entries(outcome.rejectedByReason).forEach(([reason, count]) => {
      rejectedByReason[reason] = (rejectedByReason[reason] || 0) + count;
    });
  });

  const articlesById = new Map();
  incomingArticles.forEach((article) => articlesById.set(article.id, article));
  const uniqueArticles = Array.from(articlesById.values());
  const now = new Date();
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const tomorrowStart = todayStart + 24 * 60 * 60 * 1000;
  const freshness = {
    articlesPublishedLast15Minutes: 0,
    articlesPublishedLastHour: 0,
    articlesPublishedLast6Hours: 0,
    articlesPublishedLast24Hours: 0,
    articlesPublishedToday: 0
  };
  uniqueArticles.forEach((article) => {
    const publishedAt = Date.parse(article.publishedAt);
    if (!Number.isFinite(publishedAt)) return;
    const age = now.getTime() - publishedAt;
    if (publishedAt >= todayStart && publishedAt < tomorrowStart) freshness.articlesPublishedToday += 1;
    if (age <= 24 * 60 * 60 * 1000) freshness.articlesPublishedLast24Hours += 1;
    if (age <= 6 * 60 * 60 * 1000) freshness.articlesPublishedLast6Hours += 1;
    if (age <= 60 * 60 * 1000) freshness.articlesPublishedLastHour += 1;
    if (age <= 15 * 60 * 1000) freshness.articlesPublishedLast15Minutes += 1;
  });

  return {
    sourcesPlanned: sources.length,
    sourcesAttempted: sources.length,
    sourcesSucceeded,
    sourcesWithArticles,
    sourcesWithoutArticles: sourcesSucceeded - sourcesWithArticles,
    sourcesFailed: failures.length,
    failures,
    itemsAvailable,
    itemsProcessed,
    itemsSkippedByLimit,
    articlesAccepted: incomingArticles.length,
    articlesRejected: Object.values(rejectedByReason).reduce((total, count) => total + count, 0),
    ...freshness,
    articlesWithImages: uniqueArticles.filter((article) => Boolean(article.image)).length,
    articlesWithoutImages: uniqueArticles.filter((article) => !article.image).length,
    rejectedByReason,
    duplicateArticles: incomingArticles.length - articlesById.size,
    articles: uniqueArticles,
    sourceResults
  };
}

async function collectCatalogSources(sources, options = {}) {
  const collectOneSource = options.collectSource || collectSource;
  const results = await mapSettledWithConcurrency(sources, collectOneSource);
  const collection = summarizeCollection(sources, results);
  const videoSources = Array.isArray(options.videoSources) ? options.videoSources : [];
  const videoSourceLoadError = options.videoSourceLoadError;
  if (!videoSources.length && !videoSourceLoadError) return collection;

  let videoCollection;
  if (videoSourceLoadError) {
    videoCollection = {
      articles: [],
      sourceResults: new Map(),
      failures: [],
      sourcesPlanned: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      sourcesWithArticles: 0,
      sourcesWithoutArticles: 0,
      duplicateSources: 0,
      itemsAvailable: 0,
      itemsProcessed: 0,
      articlesAccepted: 0,
      duplicateVideos: 0,
      rejectedByReason: {},
      catalogError: String(videoSourceLoadError && videoSourceLoadError.message || videoSourceLoadError).slice(0, 500)
    };
  } else {
    try {
      const collectVideos = options.collectVideoSources ||
        require("./video-collector").collectVideoSources;
      videoCollection = await collectVideos(videoSources, options.videoOptions || {});
    } catch (error) {
      const message = String(error && error.message || error).slice(0, 300);
      const failure = new Error(message);
      const sourceResults = new Map(videoSources.map((source) => [source.url, {
        status: "rejected",
        reason: failure
      }]));
      videoCollection = {
        articles: [],
        sourceResults,
        failures: videoSources.map((source) => ({
          sourceId: source.sourceId,
          name: source.name,
          error: message
        })),
        sourcesPlanned: videoSources.length,
        sourcesSucceeded: 0,
        sourcesFailed: videoSources.length,
        sourcesWithArticles: 0,
        sourcesWithoutArticles: 0,
        duplicateSources: 0,
        itemsAvailable: 0,
        itemsProcessed: 0,
        articlesAccepted: 0,
        duplicateVideos: 0,
        rejectedByReason: { collector_error: videoSources.length }
      };
    }
  }
  const articleById = new Map(collection.articles.map((article) => [article.id, article]));
  videoCollection.articles.forEach((article) => articleById.set(article.id, article));
  const sourceResults = new Map([...collection.sourceResults, ...videoCollection.sourceResults]);
  const rejectedByReason = { ...collection.rejectedByReason };
  Object.entries(videoCollection.rejectedByReason).forEach(([reason, count]) => {
    rejectedByReason[reason] = (rejectedByReason[reason] || 0) + count;
  });
  const failures = [...collection.failures, ...videoCollection.failures];
  const allSources = [...sources, ...videoSources];

  return {
    ...collection,
    sourcesPlanned: allSources.length,
    sourcesAttempted: allSources.length,
    sourcesSucceeded: collection.sourcesSucceeded + videoCollection.sourcesSucceeded,
    sourcesWithArticles: collection.sourcesWithArticles + videoCollection.sourcesWithArticles,
    sourcesWithoutArticles: collection.sourcesWithoutArticles + videoCollection.sourcesWithoutArticles,
    duplicateSources: (collection.duplicateSources || 0) + videoCollection.duplicateSources,
    sourcesFailed: collection.sourcesFailed + videoCollection.sourcesFailed,
    failures,
    itemsAvailable: collection.itemsAvailable + videoCollection.itemsAvailable,
    itemsProcessed: collection.itemsProcessed + videoCollection.itemsProcessed,
    articlesAccepted: collection.articlesAccepted + videoCollection.articlesAccepted,
    articlesRejected: collection.articlesRejected +
      Object.values(videoCollection.rejectedByReason).reduce((total, count) => total + count, 0),
    rejectedByReason,
    duplicateArticles: collection.duplicateArticles + videoCollection.duplicateVideos,
    articles: Array.from(articleById.values()),
    sourceResults,
    videoCollection: {
      sourcesPlanned: videoCollection.sourcesPlanned,
      sourcesSucceeded: videoCollection.sourcesSucceeded,
      sourcesFailed: videoCollection.sourcesFailed,
      sourcesWithArticles: videoCollection.sourcesWithArticles,
      sourcesWithoutArticles: videoCollection.sourcesWithoutArticles,
      uniqueChannels: videoCollection.uniqueChannels,
      duplicateSources: videoCollection.duplicateSources,
      itemsAvailable: videoCollection.itemsAvailable,
      itemsProcessed: videoCollection.itemsProcessed,
      articlesAccepted: videoCollection.articlesAccepted,
      duplicateVideos: videoCollection.duplicateVideos,
      articlesUnique: videoCollection.articles.length,
      rejectedByReason: videoCollection.rejectedByReason,
      ...(videoCollection.catalogError ? { catalogError: videoCollection.catalogError } : {})
    }
  };
}

/**
 * Verrou atomique d'exécution dans Firestore avec expiration de 6 minutes.
 * Empêche tout chevauchement avec Cloudflare Workers ou un run concurrent.
 */
async function withCollectionLock(callback) {
  const lockRef = db.collection("info_feed_state").doc("collector_lock");
  const token = `github-${crypto.randomUUID()}`;
  const now = Date.now();

  const acquired = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(lockRef);
    const lockUntil = snapshot.exists ? snapshot.get("lockUntil") : null;
    if (lockUntil && lockUntil.toMillis() > now) {
      return false;
    }
    transaction.set(lockRef, {
      token,
      lockedBy: COLLECTOR_SOURCE,
      collectorName: COLLECTOR_NAME,
      lockUntil: Timestamp.fromMillis(now + 6 * 60 * 1000), // expire après 6 min
      startedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return true;
  });

  if (!acquired) {
    console.log("ℹ️ Collecte différée : une autre exécution détient le verrou actif.");
    return { skipped: true, reason: "lock_held" };
  }

  try {
    return await callback();
  } finally {
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(lockRef);
        if (snapshot.exists && snapshot.get("token") === token) {
          transaction.delete(lockRef);
        }
      });
    } catch (releaseErr) {
      console.warn("Avertissement libération verrou:", releaseErr.message);
    }
  }
}

async function upsertSources(sourceResults, sources) {
  const now = FieldValue.serverTimestamp();

  for (let offset = 0; offset < sources.length; offset += 400) {
    const chunk = sources.slice(offset, offset + 400);
    const refs = chunk.map((source) => db.collection("info_sources").doc(sourceId(source)));
    const snapshots = await db.getAll(...refs);
    const batch = db.batch();
    snapshots.forEach((snapshot, index) => {
      const source = chunk[index];
      const result = sourceResults.get(source.url);
      const outcome = result && result.status === "fulfilled" ? result.value : null;
      const lastFetchStatus = result && result.status === "rejected"
        ? "error"
        : outcome && outcome.articles.length
          ? "ok"
          : outcome && outcome.itemsAvailable
            ? "no_valid_articles"
            : "empty";
      batch.set(snapshot.ref, {
        id: snapshot.id,
        name: source.name,
        url: source.url,
        website: source.website || source.url,
        feedUrl: source.feedUrl || "",
        category: source.category,
        language: source.language,
        country: source.country || "",
        region: source.region || "",
        countryCode: source.countryCode || "",
        isActive: true,
        ...(snapshot.exists ? {} : { createdAt: now }),
        lastFetchStatus,
        lastItemsAvailable: outcome ? outcome.itemsAvailable : 0,
        lastItemsProcessed: outcome ? outcome.itemsProcessed : 0,
        lastArticleCount: outcome ? outcome.articles.length : 0,
        lastRejectedArticleCount: outcome
          ? Object.values(outcome.rejectedByReason).reduce((total, count) => total + count, 0)
          : 0,
        lastFetchError: result && result.status === "rejected"
          ? String(result.reason && result.reason.message || result.reason).slice(0, 500)
          : FieldValue.delete(),
        lastFetchedAt: now,
        lastCollector: COLLECTOR_NAME,
        updatedAt: now
      }, { merge: true });
    });
    await batch.commit();
  }
}

async function upsertArticles(incoming) {
  const unique = new Map();
  incoming.forEach((article) => unique.set(article.id, article));
  const articles = Array.from(unique.values());
  if (!articles.length) return { storedCount: 0, createdCount: 0, updatedCount: 0 };

  let createdCount = 0;
  let updatedCount = 0;

  // Traiter par blocs de 400 documents max par batch Firestore
  for (let offset = 0; offset < articles.length; offset += 400) {
    const chunk = articles.slice(offset, offset + 400);
    const refs = chunk.map((article) => db.collection("info_articles").doc(article.id));
    const snapshots = await db.getAll(...refs);
    const batch = db.batch();

    snapshots.forEach((snapshot, index) => {
      const article = chunk[index];
      const existing = snapshot.exists ? snapshot.data() : {};
      if (snapshot.exists) updatedCount += 1;
      else createdCount += 1;
      batch.set(snapshot.ref, {
        ...article,
        publishedAt: Timestamp.fromDate(new Date(article.publishedAt)),
        collectedAt: Timestamp.fromDate(new Date(article.collectedAt)),
        syncedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        promotionCount: Number.isFinite(existing.promotionCount) ? existing.promotionCount : 0,
        lastPromotedAt: existing.lastPromotedAt || null,
        lastPromotedCycle: existing.lastPromotedCycle || null,
        featuredAt: existing.featuredAt || null,
        featuredCycleId: existing.featuredCycleId || null,
        ...(snapshot.exists ? {} : { createdAt: FieldValue.serverTimestamp() })
      }, { merge: true });
    });

    await batch.commit();
  }
  return {
    storedCount: articles.length,
    createdCount,
    updatedCount
  };
}

async function selectAndPromote(cycleId) {
  const candidates = await db.collection("info_articles")
    .orderBy("lastPromotedAt", "asc")
    .orderBy("publishedAt", "desc")
    .limit(PAGE_SIZE)
    .get();

  const now = Timestamp.now();
  const batch = db.batch();
  const featuredArticleIds = candidates.docs.map((snapshot, index) => {
    batch.set(snapshot.ref, {
      lastPromotedAt: now,
      lastPromotedCycle: cycleId,
      promotionCount: 1,
      featuredAt: now,
      featuredCycleId: cycleId,
      featuredRank: index,
      updatedAt: now
    }, { merge: true });
    return snapshot.id;
  });

  if (!candidates.empty) await batch.commit();
  return featuredArticleIds;
}

async function writeAggregateStats(cycleId, storedCount, featuredCount, sourceCount) {
  const total = await db.collection("info_articles").count().get();
  await db.collection("info_article_stats").doc("global").set({
    articlesTotal: total.data().count,
    collectedInCycle: storedCount,
    featuredInCycle: featuredCount,
    activeSources: sourceCount,
    feedCycleId: cycleId,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  const topicCounts = new Map();
  const featured = await db.collection("info_articles")
    .where("featuredCycleId", "==", cycleId)
    .get();
  featured.docs.forEach((snapshot) => {
    const topics = Array.isArray(snapshot.get("topics")) ? snapshot.get("topics") : [];
    const values = new Set([String(snapshot.get("category") || "Autres"), ...topics.map(String)]);
    values.forEach((topic) => topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1));
  });

  const collection = db.collection("info_topic_stats");
  const existing = await collection.get();
  const updates = new Map(existing.docs.map((snapshot) => [snapshot.id, {
    ref: snapshot.ref,
    data: { featuredCount: 0, feedCycleId: cycleId, updatedAt: FieldValue.serverTimestamp() }
  }]));
  topicCounts.forEach((count, topic) => {
    const id = stableId(topic.toLocaleLowerCase()).slice(0, 40);
    updates.set(id, {
      ref: collection.doc(id),
      data: { topic, featuredCount: count, feedCycleId: cycleId, updatedAt: FieldValue.serverTimestamp() }
    });
  });
  const writes = Array.from(updates.values());
  for (let offset = 0; offset < writes.length; offset += 450) {
    const batch = db.batch();
    writes.slice(offset, offset + 450).forEach(({ ref, data }) => batch.set(ref, data, { merge: true }));
    await batch.commit();
  }
}

function collectionStateMetrics(collection) {
  return {
    sourcesPlanned: collection.sourcesPlanned,
    sourcesAttempted: collection.sourcesAttempted,
    sourcesSucceeded: collection.sourcesSucceeded,
    sourcesWithArticles: collection.sourcesWithArticles,
    sourcesWithoutArticles: collection.sourcesWithoutArticles,
    sourcesFailed: collection.sourcesFailed,
    sourceFailures: collection.failures.slice(0, 20),
    sourceFailureDetailsOmitted: Math.max(0, collection.failures.length - 20),
    rssItemsAvailable: collection.itemsAvailable,
    rssItemsProcessed: collection.itemsProcessed,
    rssItemsSkippedByLimit: collection.itemsSkippedByLimit,
    articlesAccepted: collection.articlesAccepted,
    articlesRejected: collection.articlesRejected,
    articlesPublishedLast15Minutes: collection.articlesPublishedLast15Minutes,
    articlesPublishedLastHour: collection.articlesPublishedLastHour,
    articlesPublishedLast6Hours: collection.articlesPublishedLast6Hours,
    articlesPublishedLast24Hours: collection.articlesPublishedLast24Hours,
    articlesPublishedToday: collection.articlesPublishedToday,
    articlesWithImages: collection.articlesWithImages,
    articlesWithoutImages: collection.articlesWithoutImages,
    articlesRejectedByReason: collection.rejectedByReason,
    duplicateArticles: collection.duplicateArticles
  };
}

function getArgumentValue(name, args = process.argv) {
  const index = args.indexOf(name);
  if (index >= 0) return args[index + 1] || "";
  const prefix = `${name}=`;
  const inline = args.find((argument) => argument.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : "";
}

function writeGeneratedFile(filePath, contents) {
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, contents, "utf8");
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  fs.renameSync(temporaryPath, filePath);
}

async function runFileCollector(outputDirectory) {
  const startTime = Date.now();
  const generatedAt = new Date();
  console.log(`[${generatedAt.toISOString()}] Collecte RSS en mode fichier, sans Firebase Admin...`);
  let videoSources = [];
  let videoSourceLoadError = null;
  try {
    videoSources = require("./video-collector").loadVideoSources();
  } catch (error) {
    videoSourceLoadError = error;
    console.error("Chargement du catalogue vidéo impossible; les articles écrits restent collectés.", error);
  }
  const sources = [...SEED_SOURCES, ...videoSources];
  const collection = await collectCatalogSources(SEED_SOURCES, { videoSources, videoSourceLoadError });
  const output = buildPublicFeed(collection, sources, generatedAt);
  output.sourcesStatus.videoCollection = collection.videoCollection || {
    sourcesPlanned: 0,
    sourcesSucceeded: 0,
    sourcesFailed: 0,
    articlesUnique: 0,
    rejectedByReason: {}
  };
  const directory = path.resolve(outputDirectory);
  fs.mkdirSync(directory, { recursive: true });
  const generationId = crypto.createHash("sha256")
    .update(`${generatedAt.toISOString()}:${output.feed.articleCount}:${collection.articlesAccepted || 0}`)
    .digest("hex");
  output.feed.generationId = generationId;
  output.feedJson = JSON.stringify(output.feed);
  output.feedBytes = Buffer.byteLength(output.feedJson, "utf8");
  output.report.feedBytes = output.feedBytes;
  writeGeneratedFile(path.join(directory, "feed.json"), output.feedJson);
  const homeFeed = buildHomeFeed(output.feed, generatedAt, { maxArticles: 80, maxArticlesPerSource: 3 });
  homeFeed.payload.generationId = generationId;
  homeFeed.json = JSON.stringify(homeFeed.payload);
  writeGeneratedFile(path.join(directory, "home-feed.json"), homeFeed.json);
  const pageRecords = paginateArticles(output.feed.articles, generatedAt.toISOString(), generationId);
  pageRecords.forEach((page) => {
    writeGeneratedFile(path.join(directory, page.file), JSON.stringify(page.payload));
  });
  const feedIndex = buildFeedIndex(output.feed, homeFeed.payload, pageRecords, generationId);
  writeGeneratedFile(path.join(directory, "feed-index.json"), JSON.stringify(feedIndex));
  writeGeneratedFile(
    path.join(directory, "sources-status.json"),
    JSON.stringify(output.sourcesStatus, null, 2)
  );
  writeGeneratedFile(path.join(directory, ".nojekyll"), "");

  const report = {
    mode: "file",
    ...output.report,
    videoCollection: collection.videoCollection,
    elapsedMs: Date.now() - startTime,
    outputDirectory: directory
  };
  console.log(JSON.stringify(report, null, 2));
  if (output.sourcesStatus.failed === sources.length) {
    throw new Error("Toutes les sources ont échoué; les fichiers de diagnostic ont été générés, mais le flux ne doit pas être publié.");
  }
  return report;
}

async function runCollector(options = {}) {
  const startTime = Date.now();
  const outputDirectory = options.outputDirectory || getArgumentValue("--output-dir");
  const dryRun = options.dryRun === true || process.argv.includes("--dry-run");
  if (outputDirectory) return runFileCollector(outputDirectory);

  if (dryRun) {
    console.log(`[${new Date().toISOString()}] Démarrage de la collecte RSS en mode simulation, sans écriture Firestore...`);
    const collection = await collectCatalogSources(SEED_SOURCES);
    const report = {
      mode: "dry-run",
      ...collectionStateMetrics(collection),
      articlesUnique: collection.articles.length,
      articlesStoredInFirestore: 0,
      elapsedMs: Date.now() - startTime
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  }

  initFirebase();
  console.log(`[${new Date().toISOString()}] Démarrage de la collecte RSS via ${COLLECTOR_NAME}...`);

  const outcome = await withCollectionLock(async () => {
    const stateRef = db.collection("info_feed_state").doc("current");
    await stateRef.set({
      collectorStatus: "collecting",
      lastAttemptedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    try {
      const sources = SEED_SOURCES;
      const collection = await collectCatalogSources(sources);
      collection.failures.forEach((failure) => {
        console.warn(`⚠️ Source en échec : ${failure.name} -> ${failure.error}`);
      });

      await upsertSources(collection.sourceResults, sources);
      await stateRef.set(collectionStateMetrics(collection), { merge: true });
      if (collection.sourcesFailed === sources.length) {
        throw new Error("Toutes les sources RSS ont échoué.");
      }

      const writeResult = await upsertArticles(collection.articles);

      const cycleId = `${Date.now()}-github-${crypto.randomUUID().slice(0, 8)}`;
      const featuredArticleIds = await selectAndPromote(cycleId);

      await stateRef.set({
        feedCycleId: cycleId,
        featuredArticleIds,
        featuredCount: featuredArticleIds.length,
        sourceCount: collection.sourcesSucceeded,
        collectedArticleCount: writeResult.storedCount,
        articlesStored: writeResult.storedCount,
        articlesCreated: writeResult.createdCount,
        articlesUpdated: writeResult.updatedCount,
        lastCollector: COLLECTOR_NAME,
        collectorSource: COLLECTOR_SOURCE,
        nextExpectedCollector: "Cloudflare Workers",
        nextExpectedMinutes: ":00 et :30 UTC",
        publishedAt: FieldValue.serverTimestamp(),
        lastSyncAt: FieldValue.serverTimestamp(),
        lastSuccessfulSyncAt: FieldValue.serverTimestamp(),
        collectorStatus: "success",
        lastError: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      await writeAggregateStats(
        cycleId,
        writeResult.storedCount,
        featuredArticleIds.length,
        collection.sourcesSucceeded
      );

      return {
        success: true,
        cycleId,
        ...collectionStateMetrics(collection),
        articlesUnique: collection.articles.length,
        storedCount: writeResult.storedCount,
        createdCount: writeResult.createdCount,
        updatedCount: writeResult.updatedCount,
        featuredCount: featuredArticleIds.length,
        sourceCount: collection.sourcesSucceeded
      };
    } catch (error) {
      await stateRef.set({
        collectorStatus: "error",
        lastError: String(error && error.message || error).slice(0, 500),
        lastFailedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      throw error;
    }
  });

  const durationMs = Date.now() - startTime;
  console.log(`✓ Collecte ${COLLECTOR_NAME} terminée en ${durationMs} ms (résultat : ${JSON.stringify(outcome)})`);
  return outcome;
}

if (require.main === module) {
  runCollector({
    dryRun: process.argv.includes("--dry-run"),
    outputDirectory: getArgumentValue("--output-dir")
  })
    .then((result) => {
      process.exitCode = result && result.mode === "dry-run" && result.sourcesSucceeded === 0 ? 1 : 0;
    })
    .catch((err) => {
      console.error(`❌ Erreur fatale collecteur ${COLLECTOR_NAME}:`, err);
      process.exitCode = 1;
    });
}

module.exports = {
  articleFromItem,
  collectCatalogSources,
  collectSourceItems,
  runCollector,
  runFileCollector,
  sourceId
};
