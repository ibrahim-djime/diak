import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-auth.js";
import { auth, db } from "./client/firebase-init.js";

const PAGE_SIZE = 70;
const ARCHIVE_BATCH_SIZE = PAGE_SIZE + 1;
const FEED_STATE_PATH = ["info_feed_state", "current"];
let archiveCursor = null;
let archiveEnded = false;
let currentFeedCycleId = null;

async function readFirestore(operation, read) {
  let timeout;
  try {
    return await Promise.race([
      read(),
      new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error("Timed out after 6000ms")), 6000);
      })
    ]);
  } catch (error) {
    const code = error && error.code ? ` (${error.code})` : "";
    const detail = error && error.message ? error.message : String(error);
    const wrapped = new Error(`${operation} failed${code}: ${detail}`);
    wrapped.name = "InfoFirestoreReadError";
    console.error(`[InfoFirestore] ${operation} failed`, error);
    throw wrapped;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function getSignedInUser() {
  const user = auth.currentUser;
  return user && !user.isAnonymous ? user : null;
}

function getAuthenticatedUser() {
  return auth.currentUser || null;
}

function waitForCurrentUser() {
  const currentUser = getAuthenticatedUser();
  if (currentUser) return Promise.resolve(currentUser);
  return new Promise((resolve) => {
    let unsubscribe = () => {};
    const timeout = setTimeout(() => {
      unsubscribe();
      resolve(getAuthenticatedUser());
    }, 4000);
    unsubscribe = onAuthStateChanged(auth, (resolvedUser) => {
      clearTimeout(timeout);
      unsubscribe();
      resolve(resolvedUser || null);
    });
  });
}

function toArticle(id, data) {
  const title = String(data.title || "").trim();
  const originalUrl = String(data.originalUrl || data.link || "").trim();
  if (!title || !originalUrl) return null;

  const rawPublishedAt = data.publishedAt || data.pubDate;
  const publishedAt = rawPublishedAt && typeof rawPublishedAt.toDate === "function"
    ? rawPublishedAt.toDate()
    : rawPublishedAt ? new Date(rawPublishedAt) : null;
  const hasPublishedAt = publishedAt && !Number.isNaN(publishedAt.getTime());

  return {
    id,
    title,
    source: String(data.sourceName || data.source || "Actualité"),
    sourceName: String(data.sourceName || data.source || "Actualité"),
    sourceId: String(data.sourceId || ""),
    sourceUrl: String(data.sourceUrl || ""),
    category: String(data.category || "Monde"),
    region: String(data.region || ""),
    country: String(data.country || ""),
    city: String(data.city || ""),
    language: String(data.language || ""),
    topics: Array.isArray(data.topics) ? data.topics.map(String) : [],
    featuredRank: Number.isFinite(data.featuredRank) ? data.featuredRank : null,
    description: String(data.description || data.content || ""),
    publishedAt: hasPublishedAt ? publishedAt.toISOString() : "",
    pubDate: hasPublishedAt ? publishedAt.toISOString() : "",
    date: !hasPublishedAt
      ? ""
      : publishedAt.toLocaleDateString("fr-FR", {
        day: "numeric",
        month: "long",
        year: "numeric"
      }),
    image: String(data.image || ""),
    alt: title,
    originalUrl,
    link: String(data.link || data.originalUrl || ""),
    isStoredArticle: true
  };
}

function articleKey(article) {
  const rawUrl = String(article.originalUrl || "").trim();
  if (!rawUrl) return String(article.id);

  try {
    const url = new URL(rawUrl);
    url.hash = "";
    Array.from(url.searchParams.keys()).forEach((key) => {
      if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key)) {
        url.searchParams.delete(key);
      }
    });
    url.searchParams.sort();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return url.href.toLowerCase();
  } catch (error) {
    return rawUrl.toLowerCase();
  }
}

let localFeedCache = null;
let localFeedCursor = 0;

async function loadLocalFeed() {
  if (localFeedCache) return localFeedCache;
  const urls = [
    "./info-local-feed.json",
    "firebase/info-local-feed.json",
    "/firebase/info-local-feed.json"
  ];
  for (const url of urls) {
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) continue;
      const payload = await response.json();
      const articles = Array.isArray(payload?.articles) ? payload.articles : Array.isArray(payload) ? payload : [];
      localFeedCache = {
        generatedAt: payload?.generatedAt || null,
        sourceCount: Number(payload?.sourceCount || 0),
        articleCount: Number(payload?.articleCount || articles.length || 0),
        articles: articles
          .map((article, index) => ({
            id: String(article?.id || `local-${index}`),
            title: String(article?.title || "Sans titre"),
            source: String(article?.sourceName || article?.source || "Source"),
            sourceName: String(article?.sourceName || article?.source || "Source"),
            sourceId: String(article?.sourceId || ""),
            description: String(article?.description || ""),
            date: String(article?.date || ""),
            image: String(article?.image || ""),
            alt: String(article?.alt || article?.title || "Image article"),
            originalUrl: String(article?.originalUrl || ""),
            publishedAt: String(article?.publishedAt || ""),
            category: String(article?.category || "Monde"),
            region: String(article?.region || ""),
            country: String(article?.country || ""),
            city: String(article?.city || ""),
            language: String(article?.language || ""),
            topics: Array.isArray(article?.topics) ? article.topics.map(String) : [],
            isStoredArticle: true
          }))
          .filter((article) => article.title && article.originalUrl)
      };
      console.warn("[InfoFirestore] Fallback local feed loaded", { articles: localFeedCache.articles.length, url });
      return localFeedCache;
    } catch (_) {
      // try next
    }
  }
  localFeedCache = { generatedAt: null, sourceCount: 0, articleCount: 0, articles: [] };
  return localFeedCache;
}

function buildLocalState(localFeed) {
  return {
    feedCycleId: "local-fallback",
    publishedAt: localFeed?.generatedAt || new Date().toISOString(),
    lastCollector: "Collecte locale (fallback)",
    sourceCount: Number(localFeed?.sourceCount || 0),
    featuredArticleIds: []
  };
}

async function getFeedState() {
  try {
    const snapshot = await readFirestore(
      "getDoc(info_feed_state/current)",
      () => getDoc(doc(db, ...FEED_STATE_PATH))
    );
    if (!snapshot.exists()) {
      console.warn(
        "[InfoFirestore] info_feed_state/current is missing; loading info_articles directly."
      );
      return null;
    }
    return snapshot.data();
  } catch (error) {
    console.warn("[InfoFirestore] getFeedState failed; local fallback will be used if needed", error);
    return null;
  }
}

async function getFeaturedArticles(articleIds) {
  const snapshots = await Promise.all(
    (Array.isArray(articleIds) ? articleIds : []).map((id) =>
      readFirestore(
        `getDoc(info_articles/${String(id)})`,
        () => getDoc(doc(db, "info_articles", String(id)))
      )
    )
  );
  const seen = new Set();
  return snapshots
    .filter((snapshot) => snapshot.exists())
    .map((snapshot) => toArticle(snapshot.id, snapshot.data()))
    .filter(Boolean)
    .filter((article) => {
      const key = articleKey(article);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

async function beginFeedSession() {
  archiveCursor = null;
  archiveEnded = false;
  localFeedCursor = 0;

  let state = null;
  let articles = [];
  try {
    state = await getFeedState();
    currentFeedCycleId = String(state && state.feedCycleId || "");
    articles = (await getFeaturedArticles(state && state.featuredArticleIds)).slice(0, PAGE_SIZE);
    const displayedIds = new Set(articles.map((article) => article.id));
    const displayedKeys = new Set(articles.map(articleKey));
    if (articles.length < PAGE_SIZE) {
      articles.push(...await loadArchiveArticles(
        displayedIds,
        displayedKeys,
        PAGE_SIZE - articles.length
      ));
    }
  } catch (error) {
    console.warn("[InfoFirestore] Firestore read failed, using local fallback", error);
    articles = [];
  }

  if (!articles.length) {
    const localFeed = await loadLocalFeed();
    articles = localFeed.articles.slice(0, PAGE_SIZE);
    localFeedCursor = articles.length;
    archiveEnded = localFeedCursor >= localFeed.articles.length;
    if (!state) state = buildLocalState(localFeed);
    currentFeedCycleId = String(state?.feedCycleId || "local-fallback");
  }

  return {
    feedCycleId: currentFeedCycleId,
    articles,
    state,
    hasMore: !archiveEnded
  };
}

async function loadArchiveArticles(displayedIds, displayedKeys, requestedCount) {
  const nextArticles = [];
  while (nextArticles.length < requestedCount && !archiveEnded) {
    const articlesQuery = archiveCursor
      ? query(
        collection(db, "info_articles"),
        orderBy("publishedAt", "desc"),
        startAfter(archiveCursor),
        limit(ARCHIVE_BATCH_SIZE)
      )
      : query(
        collection(db, "info_articles"),
        orderBy("publishedAt", "desc"),
        limit(ARCHIVE_BATCH_SIZE)
      );
    const snapshot = await readFirestore(
      "getDocs(info_articles ordered by publishedAt desc)",
      () => getDocs(articlesQuery)
    );

    if (snapshot.empty) {
      archiveEnded = true;
      break;
    }

    let processedCount = 0;
    for (const articleSnapshot of snapshot.docs) {
      archiveCursor = articleSnapshot;
      processedCount += 1;
      if (displayedIds.has(articleSnapshot.id)) continue;
      const article = toArticle(articleSnapshot.id, articleSnapshot.data());
      if (!article) continue;
      const key = articleKey(article);
      if (displayedKeys.has(key)) continue;
      displayedIds.add(articleSnapshot.id);
      displayedKeys.add(key);
      nextArticles.push(article);
      if (nextArticles.length >= requestedCount) break;
    }

    if (processedCount === snapshot.size && snapshot.size < ARCHIVE_BATCH_SIZE) {
      archiveEnded = true;
    }
  }

  return nextArticles;
}

async function loadMoreInfoArticles(displayedArticles = []) {
  let state = null;
  let articles = [];
  let hasMoreFeatured = false;
  try {
    state = await getFeedState();
    currentFeedCycleId = String(state && state.feedCycleId || "");

    const displayedIds = new Set(displayedArticles.map((article) =>
      typeof article === "string" ? article : String(article.id || "")
    ));
    const displayedKeys = new Set(displayedArticles.map((article) =>
      typeof article === "string" ? article : articleKey(article)
    ));
    const currentFeatured = await getFeaturedArticles(state && state.featuredArticleIds);
    const newFeatured = [];
    currentFeatured.forEach((article) => {
      const key = articleKey(article);
      if (displayedIds.has(article.id) || displayedKeys.has(key)) return;
      displayedIds.add(article.id);
      displayedKeys.add(key);
      newFeatured.push(article);
    });
    const featuredPage = newFeatured.slice(0, PAGE_SIZE);
    hasMoreFeatured = newFeatured.length > featuredPage.length;
    const archiveArticles = await loadArchiveArticles(
      displayedIds,
      displayedKeys,
      Math.max(0, PAGE_SIZE - featuredPage.length)
    );
    articles = [...featuredPage, ...archiveArticles];
  } catch (error) {
    console.warn("[InfoFirestore] Firestore loadMore failed, using local fallback", error);
    articles = [];
  }

  if (!articles.length) {
    const localFeed = await loadLocalFeed();
    const displayedKeys = new Set(displayedArticles.map((article) =>
      typeof article === "string" ? article : articleKey(article)
    ));
    const displayedIds = new Set(displayedArticles.map((article) =>
      typeof article === "string" ? article : String(article.id || "")
    ));
    const next = [];
    hasMoreFeatured = false;
    while (localFeedCursor < localFeed.articles.length && next.length < PAGE_SIZE) {
      const article = localFeed.articles[localFeedCursor++];
      const key = articleKey(article);
      if (displayedIds.has(article.id) || displayedKeys.has(key)) continue;
      displayedIds.add(article.id);
      displayedKeys.add(key);
      next.push(article);
    }
    archiveEnded = localFeedCursor >= localFeed.articles.length;
    articles = next;
    if (!state) state = buildLocalState(localFeed);
    currentFeedCycleId = String(state?.feedCycleId || "local-fallback");
  }

  return {
    feedCycleId: currentFeedCycleId,
    articles,
    state,
    hasMore: hasMoreFeatured || !archiveEnded
  };
}

async function getVisitorProfile() {
  const user = await waitForCurrentUser();
  if (!user) return null;
  const snapshot = await readFirestore(
    `getDoc(info_visitor_profiles/${user.uid})`,
    () => getDoc(doc(db, "info_visitor_profiles", user.uid))
  );
  return snapshot.exists() ? snapshot.data() : null;
}

async function getProfileLocation() {
  const user = await waitForCurrentUser();
  if (!user || user.isAnonymous || !user.email) return null;

  const privateSnapshot = await readFirestore(
    "getDoc(private_profiles/current user)",
    () => getDoc(doc(db, "private_profiles", user.uid))
  );
  const privateProfile = privateSnapshot.exists() ? privateSnapshot.data() : {};
  if (privateProfile.locationSharingEnabled === false) return { disabled: true };

  const privateLocation = {
    city: String(privateProfile.locationCity || ""),
    region: String(privateProfile.locationRegion || ""),
    country: String(privateProfile.locationCountry || ""),
    countryCode: String(privateProfile.locationCountryCode || "")
  };
  if (privateLocation.city || privateLocation.region || privateLocation.country) {
    return privateLocation;
  }

  const userSnapshot = await readFirestore(
    "getDoc(utilisateurs/current user)",
    () => getDoc(doc(db, "utilisateurs", String(user.email).toLowerCase()))
  );
  const legacyLocation = userSnapshot.exists() && userSnapshot.data().localisation &&
    typeof userSnapshot.data().localisation === "object"
    ? userSnapshot.data().localisation
    : {};
  const location = {
    city: String(legacyLocation.ville || ""),
    region: String(legacyLocation.region || ""),
    country: String(legacyLocation.pays || ""),
    countryCode: String(legacyLocation.countryCode || "")
  };
  return location.city || location.region || location.country ? location : null;
}

async function saveVisitorProfile(profileId, profile) {
  const user = getSignedInUser();
  if (!user || user.uid !== profileId) {
    throw new Error("Un utilisateur authentifié propriétaire du profil est requis.");
  }
  await setDoc(doc(db, "info_visitor_profiles", profileId), {
    ...profile,
    visitorId: user.uid,
    profileUpdatedAt: serverTimestamp()
  }, { merge: true });
}

async function saveVisitorSession(sessionId, payload) {
  const user = getSignedInUser();
  if (!user || !sessionId || !payload) {
    throw new Error("Un utilisateur authentifié et une session valide sont requis.");
  }

  await setDoc(doc(db, "info_visitor_sessions", sessionId), {
    ...payload,
    sessionId,
    visitorId: user.uid,
    updatedAt: serverTimestamp()
  }, { merge: true });
}

async function logVisitorEvent(eventId, payload) {
  const user = getAuthenticatedUser();
  if (!user || !eventId || !payload) {
    throw new Error("Un utilisateur authentifié et un événement valide sont requis.");
  }

  await setDoc(doc(db, "info_visitor_events", eventId), {
    ...payload,
    eventId,
    visitorId: user.uid,
    createdAt: serverTimestamp()
  });
}

async function InfoFirebaseAnalytics(action, parameters) {
  const user = getAuthenticatedUser();
  if (!user) return null;

  const eventId = user.uid + "_" + Date.now().toString(36) + "_" +
    Math.random().toString(36).slice(2, 8);
  try {
    await logVisitorEvent(eventId, {
      action: String(action || "").trim(),
      parameters: parameters && typeof parameters === "object" ? parameters : {},
      anonymousSessionId: parameters && parameters.anonymous_session_id
        ? parameters.anonymous_session_id
        : null,
      clientCreatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.warn("Envoi analytique Information impossible:", error.message || error);
  }
  return null;
}

window.InfoFirestore = {
  beginFeedSession,
  loadMoreInfoArticles,
  getFeedState,
  getVisitorProfile,
  getProfileLocation,
  saveVisitorProfile,
  saveVisitorSession,
  logVisitorEvent,
  currentVisitorId: () => {
    const user = getSignedInUser();
    return user ? user.uid : null;
  },
  InfoFirebaseAnalytics
};

window.InfoFirebaseAnalytics = InfoFirebaseAnalytics;
window.InfoFirestoreReady = true;
window.dispatchEvent(new Event("info:firebase-ready"));
