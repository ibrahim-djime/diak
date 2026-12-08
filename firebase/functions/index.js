"use strict";

const crypto = require("node:crypto");
const Parser = require("rss-parser");
const { initializeApp } = require("firebase-admin/app");
const { FieldPath, FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { logger } = require("firebase-functions");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const {
  articleCategory,
  articleEventLocation,
  articleImage,
  normalizeUrl,
  parsePublicationDate,
  stableId
} = require("./feed-utils");
const {
  fetchSourceFeed,
  loadSources,
  mapSettledWithConcurrency
} = require("./source-catalog");

const EXPECTED_PROJECT_ID = "lumina-analytics";
const PAGE_SIZE = 30;
const MIGRATION_BATCH_SIZE = 400;
const parser = new Parser({
  timeout: 20000,
  headers: { "User-Agent": "Lumesys-NewsCollector/1.0" },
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

const SEED_SOURCES = loadSources();

initializeApp({ projectId: EXPECTED_PROJECT_ID });
const db = getFirestore();

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sourceId(source) {
  return stableId(normalizeurl(source.url)).slice(0, 40);
}

function articleFromItem(source, item) {
  const originalUrl = item.link || item.guid;
  const title = cleanText(item.title, 220);
  const publishedAt = parsePublicationDate(item.isoDate || item.pubDate);
  if (!title || !originalUrl || !publishedAt) return null;

  let normalizedUrl;
  try {
    normalizedUrl = normalizeurl(originalUrl);
  } catch (error) {
    logger.warn("URL d'article ignorée", { source: source.name, message: error.message });
    return null;
  }

  const description = cleanText(item.contentSnippet || item.content || item.description, 5000);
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
    verificationStatus: "pending",
    isActive: true,
    promotionCount: 0,
    lastPromotedAt: null,
    lastPromotedCycle: null,
    featuredAt: null,
    featuredCycleId: null,
    featuredRank: null,
    publishedAt: Timestamp.fromDate(publishedAt),
    collectedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    ...(source.city ? { publisherCity: source.city } : {}),
    ...(source.region ? { publisherRegion: source.region } : {}),
    ...(source.country ? { publisherCountry: source.country } : {}),
    ...(source.countryCode ? { publisherCountryCode: source.countryCode } : {})
  };
}

async function collectSource(source) {
  const feed = await fetchSourceFeed(source, parser);
  return (feed.items || [])
    .slice(0, 50)
    .map((item) => articleFromItem(source, item))
    .filter(Boolean);
}

async function withCollectionLock(callback) {
  const lockRef = db.collection("info_feed_state").doc("collector_lock");
  const token = crypto.randomUUID();
  const acquired = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(lockRef);
    const lockUntil = snapshot.exists ? snapshot.get("lockUntil") : null;
    if (lockUntil && lockUntil.toMillis() > Date.now()) return false;
    transaction.set(lockRef, {
      token,
      lockUntil: Timestamp.fromMillis(Date.now() + 7 * 60 * 1000),
      updatedAt: FieldValue.serverTimestamp()
    });
    return true;
  });

  if (!acquired) {
    logger.info("Collecte ignorée : une autre exécution détient le verrou.");
    return;
  }

  try {
    await callback();
  } finally {
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(lockRef);
      if (snapshot.exists && snapshot.get("token") === token) {
        transaction.delete(lockRef);
      }
    });
  }
}

async function migratePromotionFields(stateRef) {
  const state = await stateRef.get();
  if (Number(state.get("promotionSchemaVersion")) >= 1) return;

  const articles = db.collection("info_articles");
  let cursor = null;
  while (true) {
    let pageQuery = articles.orderBy(FieldPath.documentId()).limit(MIGRATION_BATCH_SIZE);
    if (cursor) pageQuery = pageQuery.startAfter(cursor);
    const page = await pageQuery.get();
    if (page.empty) break;

    let batch = db.batch();
    let writes = 0;
    page.docs.forEach((snapshot) => {
      const data = snapshot.data();
      const updates = {};
      if (!Number.isFinite(data.promotionCount)) updates.promotionCount = 0;
      if (!("lastPromotedAt" in data)) updates.lastPromotedAt = null;
      if (!("lastPromotedCycle" in data)) updates.lastPromotedCycle = null;
      if (!("featuredAt" in data)) updates.featuredAt = null;
      if (!("featuredCycleId" in data)) updates.featuredCycleId = null;
      if (Object.keys(updates).length) {
        batch.set(snapshot.ref, updates, { merge: true });
        writes += 1;
      }
    });
    if (writes) await batch.commit();
    cursor = page.docs[page.docs.length - 1];
    if (page.size < MIGRATION_BATCH_SIZE) break;
  }

  await stateRef.set({
    promotionSchemaVersion: 1,
    promotionSchemaUpdatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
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
        lastFetchStatus: result && result.status === "fulfilled" ? "ok" : "error",
        lastFetchedAt: now,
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
  if (!articles.length) return 0;

  for (let offset = 0; offset < articles.length; offset += 400) {
    const chunk = articles.slice(offset, offset + 400);
    const refs = chunk.map((article) => db.collection("info_articles").doc(article.id));
    const snapshots = await db.getAll(...refs);
    const batch = db.batch();
    snapshots.forEach((snapshot, index) => {
      const article = chunk[index];
      const existing = snapshot.exists ? snapshot.data() : {};
      batch.set(snapshot.ref, {
        ...article,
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
  return articles.length;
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
  const articleStats = db.collection("info_article_stats").doc("global");
  await articleStats.set({
    articlesTotal: total.data().count,
    collectedInCycle: storedCount,
    featuredInCycle: featuredCount,
    activeSources: sourceCount,
    feedCycleId: cycleId,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  const topicCounts = new Map();
  const featuredSnapshot = await db.collection("info_articles")
    .where("featuredCycleId", "==", cycleId)
    .get();
  for (const snapshot of featuredSnapshot.docs) {
    const topics = Array.isArray(snapshot.get("topics")) ? snapshot.get("topics") : [];
    const category = String(snapshot.get("category") || "Autres");
    const values = new Set([category, ...topics.map(String)]);
    values.forEach((topic) => topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1));
  }

  const topicStats = db.collection("info_topic_stats");
  const existingTopics = await topicStats.get();
  const topicUpdates = new Map();
  existingTopics.docs.forEach((snapshot) => {
    topicUpdates.set(snapshot.id, {
      ref: snapshot.ref,
      data: {
        featuredCount: 0,
        feedCycleId: cycleId,
        updatedAt: FieldValue.serverTimestamp()
      }
    });
  });
  topicCounts.forEach((count, topic) => {
    const id = stableId(topic.toLocaleLowerCase()).slice(0, 40);
    topicUpdates.set(id, {
      ref: topicStats.doc(id),
      data: {
        topic,
        featuredCount: count,
        feedCycleId: cycleId,
        updatedAt: FieldValue.serverTimestamp()
      }
    });
  });
  const updates = Array.from(topicUpdates.values());
  for (let offset = 0; offset < updates.length; offset += 450) {
    const batch = db.batch();
    updates.slice(offset, offset + 450).forEach(({ ref, data }) => {
      batch.set(ref, data, { merge: true });
    });
    await batch.commit();
  }
}

async function collectAndPublish() {
  if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== EXPECTED_PROJECT_ID) {
    throw new Error(`Projet Firebase inattendu: ${process.env.GCLOUD_PROJECT}`);
  }

  await withCollectionLock(async () => {
    const stateRef = db.collection("info_feed_state").doc("current");
    await stateRef.set({
      collectorStatus: "collecting",
      lastAttemptedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    try {
      await migratePromotionFields(stateRef);

      const sources = SEED_SOURCES;
      const results = await mapSettledWithConcurrency(sources, collectSource);
      const failures = results.filter((result) => result.status === "rejected");
      failures.forEach((result) => {
        const source = sources[results.indexOf(result)];
        logger.error("Collecte RSS impossible", {
          source: source.name,
          message: result.reason && result.reason.message
        });
      });
      const incoming = results
        .filter((result) => result.status === "fulfilled")
        .flatMap((result) => result.value);
      const sourceResults = new Map(sources.map((source, index) => [source.url, results[index]]));
      const sourceCount = sources.length - failures.length;
      await upsertSources(sourceResults, sources);
      if (failures.length === sources.length) {
        throw new Error("Aucune source RSS n'a pu être collectée.");
      }

      const storedCount = await upsertArticles(incoming);
      const cycleId = `${Date.now()}-${crypto.randomUUID()}`;
      const featuredArticleIds = await selectAndPromote(cycleId);

      await stateRef.set({
        feedCycleId: cycleId,
        featuredArticleIds,
        featuredCount: featuredArticleIds.length,
        sourceCount,
        collectedArticleCount: storedCount,
        publishedAt: FieldValue.serverTimestamp(),
        lastSyncAt: FieldValue.serverTimestamp(),
        lastSuccessfulSyncAt: FieldValue.serverTimestamp(),
        collectorStatus: "success",
        lastError: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      await writeAggregateStats(cycleId, storedCount, featuredArticleIds.length, sourceCount);

      logger.info("Cycle Information terminé", {
        projectId: EXPECTED_PROJECT_ID,
        feedCycleId: cycleId,
        collectedArticleCount: storedCount,
        featuredCount: featuredArticleIds.length,
        sourceFailures: failures.length
      });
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
}

exports.collectInformation = onSchedule({
  schedule: "every 8 minutes",
  timeZone: "UTC",
  region: "us-central1",
  timeoutSeconds: 540,
  memory: "512MiB",
  maxInstances: 1
}, collectAndPublish);
