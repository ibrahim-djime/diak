import {
  collection,
  doc,
  getDocs,
  getDoc,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js";
import { auth, db } from "./client/firebase-init.js";
import { getInformationFeedStatus, loadInformationFeed } from "../information/info-feed.mjs?v=20261207-public-feed-r2";

const FEED_PAGE_SIZE = 30;

async function readFirestore(operation, read) {
  try {
    return await read();
  } catch (error) {
    const code = error && error.code ? ` (${error.code})` : "";
    const detail = error && error.message ? error.message : String(error);
    const wrapped = new Error(`${operation} failed${code}: ${detail}`);
    wrapped.name = "InfoFirestoreReadError";
    if (error && error.code) wrapped.code = error.code;
    console.error(`[InfoFirestore] ${operation} failed`, error);
    throw wrapped;
  }
}

function getSignedInUser() {
  const user = auth.currentUser;
  return user && !user.isAnonymous ? user : null;
}

async function getUserLocation(user) {
  const reads = await Promise.allSettled([
    readFirestore("getDoc(private_profiles/current user)", () => getDoc(doc(db, "private_profiles", user.uid))),
    readFirestore("getDoc(public_profiles/current user)", () => getDoc(doc(db, "public_profiles", String(user.email).toLowerCase()))),
    readFirestore("getDoc(utilisateurs/current user)", () => getDoc(doc(db, "utilisateurs", String(user.email).toLowerCase())))
  ]);
  const privateSnapshot = reads[0].status === "fulfilled" ? reads[0].value : null;
  const publicSnapshot = reads[1].status === "fulfilled" ? reads[1].value : null;
  const userSnapshot = reads[2].status === "fulfilled" ? reads[2].value : null;
  const privateData = privateSnapshot && privateSnapshot.exists() ? privateSnapshot.data() : {};
  const publicData = publicSnapshot && publicSnapshot.exists() ? publicSnapshot.data() : {};
  const legacyLocation = userSnapshot && userSnapshot.exists() && userSnapshot.data().localisation &&
    typeof userSnapshot.data().localisation === "object"
    ? userSnapshot.data().localisation
    : {};
  const location = {
    city: String(privateData.locationCity || publicData.ville || legacyLocation.ville || ""),
    region: String(privateData.locationRegion || publicData.region || legacyLocation.region || ""),
    country: String(privateData.locationCountry || publicData.pays || legacyLocation.pays || ""),
    countryCode: String(legacyLocation.countryCode || ""),
    timeZone: String(legacyLocation.timeZone || legacyLocation.timezone || "")
  };
  return location.city || location.region || location.country || location.timeZone ? location : null;
}

function categoryList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  if (value && typeof value === "object") {
    return Object.keys(value).filter((key) => value[key] === true || Number(value[key]) > 0);
  }
  return [];
}

function mergeSignalCounts(...sources) {
  const merged = {};
  sources.forEach((source) => {
    Object.keys(source || {}).forEach((key) => {
      merged[key] = Math.max(merged[key] || 0, Number(source[key]) || 0);
    });
  });
  return merged;
}

function deriveVisitorInsights(events, sessions) {
  const categories = {};
  const ignoredCategories = {};
  const sources = {};
  const increment = (target, key, amount) => {
    const value = String(key || "").trim();
    if (value) target[value] = Math.min(10000, (target[value] || 0) + amount);
  };
  const actionWeights = {
    article_open: 3,
    article_read: 4,
    favorite_add: 5,
    article_share: 2
  };
  let sampleSize = 0;

  events.forEach((event) => {
    const parameters = event.parameters && typeof event.parameters === "object"
      ? event.parameters
      : {};
    const action = String(event.action || "");
    const category = parameters.category || event.category;
    const source = parameters.source || event.source;
    const duration = Number(parameters.duration_seconds || parameters.durationSeconds || 0);
    const weight = actionWeights[action] || (action === "article_view" && duration >= 15 ? 1 : 0);
    if (weight) {
      increment(categories, category, weight);
      increment(sources, source, 1);
    }
    if (["article_open", "article_read", "favorite_add", "article_share"].includes(action)) {
      sampleSize += 1;
    }
    if (action === "category_ignored") increment(ignoredCategories, category, 1);
    if (action === "category_interested" && category) {
      ignoredCategories[category] = Math.max(0, (ignoredCategories[category] || 0) - 1);
    }
  });

  sessions.forEach((session) => {
    categoryList(session.visitedCategories || session.categories)
      .filter((category) => !["for-you", "top", "all"].includes(category.toLowerCase()))
      .forEach((category) => increment(categories, category, 1));
    if (categoryList(session.visitedCategories || session.categories).length) sampleSize += 1;
  });

  return { categories, ignoredCategories, sources, sampleSize };
}

async function getProfileLocation() {
  await auth.authStateReady();
  const user = getSignedInUser();
  return user && user.email ? getUserLocation(user) : null;
}

function getLocalPersonalization(location) {
  const manualLocation = location || (
    window.InfoGeo && typeof window.InfoGeo.getManual === "function"
      ? window.InfoGeo.getManual()
      : null
  );
  const preferences = window.NewsStorage
    ? new window.NewsStorage().getPreferences()
    : {};
  const insights = window.InfoAnalytics && typeof window.InfoAnalytics.getInsights === "function"
    ? window.InfoAnalytics.getInsights(manualLocation)
    : { categories: {}, ignoredCategories: {}, sampleSize: 0 };
  return {
    location: manualLocation,
    interests: categoryList(preferences.interests),
    categories: insights.categories || {},
    ignoredCategories: insights.ignoredCategories || {},
    sampleSize: Number(insights.sampleSize) || 0
  };
}

async function getVisitorPersonalization() {
  try {
    await auth.authStateReady();
  } catch (error) {
    console.warn("[InfoFirestore] Authentification indisponible pour la personnalisation.", error);
    return { authenticated: false, ...getLocalPersonalization(null) };
  }
  const user = getSignedInUser();
  if (!user || !user.email) {
    return { authenticated: false, ...getLocalPersonalization(null) };
  }

  const reads = await Promise.allSettled([
    getUserLocation(user),
    readFirestore(
      "getDoc(info_visitor_profiles/current user)",
      () => getDoc(doc(db, "info_visitor_profiles", user.uid))
    ),
    readFirestore(
      "getDocs(info_visitor_events/current user)",
      () => getDocs(query(
        collection(db, "info_visitor_events"),
        where("visitorId", "==", user.uid),
        limit(200)
      ))
    ),
    readFirestore(
      "getDocs(info_visitor_sessions/current user)",
      () => getDocs(query(
        collection(db, "info_visitor_sessions"),
        where("visitorId", "==", user.uid),
        limit(50)
      ))
    )
  ]);
  const personalizationErrors = [];
  const readResult = (result, name, fallback) => {
    if (result.status === "fulfilled") return result.value;
    personalizationErrors.push(name);
    console.warn(`[InfoFirestore] ${name} personalization data unavailable.`, result.reason);
    return fallback;
  };
  const profileLocation = readResult(reads[0], "user location", null);
  const location = profileLocation || getLocalPersonalization(null).location;
  const profileSnapshot = readResult(reads[1], "visitor profile", null);
  const profile = profileSnapshot && profileSnapshot.exists() ? profileSnapshot.data() : {};
  const eventSnapshot = readResult(reads[2], "visitor events", null);
  const sessionSnapshot = readResult(reads[3], "visitor sessions", null);
  const visitorInsights = deriveVisitorInsights(
    eventSnapshot ? eventSnapshot.docs.map((snapshot) => snapshot.data()) : [],
    sessionSnapshot ? sessionSnapshot.docs.map((snapshot) => snapshot.data()) : []
  );
  const localPersonalization = getLocalPersonalization(location);
  const interests = new Set([
    ...categoryList(profile.interests),
    ...categoryList(profile.preferredCategories),
    ...categoryList(profile.preferences && profile.preferences.interests),
    ...categoryList(profile.preferences && profile.preferences.categories),
    ...localPersonalization.interests
  ]);

  return {
    authenticated: true,
    visitorId: user.uid,
    location,
    interests: Array.from(interests),
    categories: mergeSignalCounts(localPersonalization.categories, visitorInsights.categories),
    ignoredCategories: mergeSignalCounts(localPersonalization.ignoredCategories, visitorInsights.ignoredCategories),
    sources: mergeSignalCounts(localPersonalization.sources, visitorInsights.sources),
    sampleSize: Math.max(localPersonalization.sampleSize, visitorInsights.sampleSize),
    personalizationErrors
  };
}

function toArticle(id, data) {
  const title = String(data.title || "").trim();
  const originalUrl = String(data.originalUrl || data.link || "").trim();
  const sourceName = String(data.sourceName || data.source || "").trim();
  if (!title || !originalUrl || !sourceName) return null;

  const publishedAt = data.publishedAt && typeof data.publishedAt.toDate === "function"
    ? data.publishedAt.toDate()
    : new Date(data.publishedAt || data.pubDate || "");
  if (Number.isNaN(publishedAt.getTime())) return null;
  const collectedAt = data.collectedAt && typeof data.collectedAt.toDate === "function"
    ? data.collectedAt.toDate()
    : new Date(data.collectedAt || "");
  const syncedAt = data.syncedAt && typeof data.syncedAt.toDate === "function"
    ? data.syncedAt.toDate()
    : new Date(data.syncedAt || "");

  try {
    if (!["http:", "https:"].includes(new URL(originalUrl).protocol)) return null;
  } catch {
    return null;
  }

  return {
    id,
    title,
    source: sourceName,
    sourceName,
    sourceId: String(data.sourceId || ""),
    sourceUrl: String(data.sourceUrl || ""),
    language: String(data.language || ""),
    category: String(data.category || "Autres"),
    city: String(data.city || ""),
    region: String(data.region || ""),
    country: String(data.country || data.countryCode || ""),
    countryCode: String(data.countryCode || ""),
    eventLocation: String(data.eventLocation || ""),
    publisherRegion: String(data.publisherRegion || data.region || ""),
    publisherCountry: String(data.publisherCountry || data.country || ""),
    publisherCity: String(data.publisherCity || ""),
    publisherCountryCode: String(data.publisherCountryCode || ""),
    description: String(data.description || data.content || ""),
    publishedAt: Number.isNaN(publishedAt.getTime()) ? "" : publishedAt.toISOString(),
    pubDate: Number.isNaN(publishedAt.getTime()) ? "" : publishedAt.toISOString(),
    collectedAt: Number.isNaN(collectedAt.getTime()) ? "" : collectedAt.toISOString(),
    syncedAt: Number.isNaN(syncedAt.getTime()) ? "" : syncedAt.toISOString(),
    date: Number.isNaN(publishedAt.getTime())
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

async function getFeedState() {
  const status = getInformationFeedStatus();
  return status.generatedAt ? { generatedAt: status.generatedAt } : null;
}

async function getFeaturedArticles(articleIds) {
  const ids = new Set(Array.isArray(articleIds) ? articleIds.map(String) : []);
  return (await loadInformationFeed()).filter((article) => ids.has(article.id));
}

async function beginFeedSession() {
  const articles = await getTodayInfoArticles(300);
  const state = await getFeedState();
  return {
    feedCycleId: String(state && state.generatedAt || ""),
    articles,
    state,
    hasMore: articles.length > 30
  };
}

async function loadArchiveArticles(displayedIds, displayedKeys, requestedCount) {
  const articles = await loadInformationFeed();
  return articles.filter((article) => {
    if (displayedIds.has(article.id)) return false;
    const key = articleKey(article);
    if (displayedKeys.has(key)) return false;
    displayedIds.add(article.id);
    displayedKeys.add(key);
    return true;
  }).slice(0, requestedCount);
}

function localDayBounds(timeZone) {
  const now = new Date();
  const fallbackTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  let selectedTimeZone = timeZone || fallbackTimeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: selectedTimeZone }).format(now);
  } catch {
    selectedTimeZone = fallbackTimeZone;
  }
  const dateParts = (date) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: selectedTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    return Object.fromEntries(parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]));
  };
  const utcMidnightFor = ({ year, month, day }) => {
    const localDateAsUtc = Date.UTC(year, month - 1, day);
    let result = localDateAsUtc;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: selectedTimeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
      }).formatToParts(new Date(result));
      const localAsUtc = Date.UTC(
        Number(parts.find((part) => part.type === "year").value),
        Number(parts.find((part) => part.type === "month").value) - 1,
        Number(parts.find((part) => part.type === "day").value),
        Number(parts.find((part) => part.type === "hour").value),
        Number(parts.find((part) => part.type === "minute").value),
        Number(parts.find((part) => part.type === "second").value)
      );
      result += localDateAsUtc - localAsUtc;
    }
    return new Date(result);
  };
  const today = dateParts(now);
  const tomorrowDate = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return {
    start: utcMidnightFor(today),
    end: utcMidnightFor({
      year: tomorrowDate.getUTCFullYear(),
      month: tomorrowDate.getUTCMonth() + 1,
      day: tomorrowDate.getUTCDate()
    })
  };
}

async function getTodayInfoArticles(requestedCount = 300, visitorContext = null) {
  const targetCount = Number.isInteger(requestedCount) && requestedCount > 0
    ? Math.min(requestedCount, 500)
    : 300;
  void visitorContext;
  return (await loadInformationFeed()).slice(0, targetCount);
}

async function loadMoreInfoArticles(displayedArticles = []) {
  const displayedIds = new Set(displayedArticles.map((article) =>
    typeof article === "string" ? article : String(article.id || "")
  ));
  const displayedKeys = new Set(displayedArticles.map((article) =>
    typeof article === "string" ? article : articleKey(article)
  ));
  const allArticles = await loadInformationFeed();
  const remainingArticles = allArticles.filter((article) => {
    const key = articleKey(article);
    if (displayedIds.has(article.id) || displayedKeys.has(key)) return false;
    displayedIds.add(article.id);
    displayedKeys.add(key);
    return true;
  });
  const articles = remainingArticles.slice(0, FEED_PAGE_SIZE);
  const state = await getFeedState();

  return {
    feedCycleId: String(state && state.generatedAt || ""),
    articles,
    state,
    hasMore: remainingArticles.length > articles.length
  };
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
  const user = getSignedInUser();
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
  const user = getSignedInUser();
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
  getTodayInfoArticles,
  loadMoreInfoArticles,
  getFeedState,
  getProfileLocation,
  getVisitorPersonalization,
  saveVisitorProfile,
  saveVisitorSession,
  logVisitorEvent,
  currentVisitorId: () => {
    const user = getSignedInUser();
    return user ? user.uid : null;
  },
  InfoFirebaseAnalytics
};

if (typeof window.InfoFirebaseAnalytics !== "function") {
  window.InfoFirebaseAnalytics = InfoFirebaseAnalytics;
}
window.InfoFirestoreReady = true;
window.dispatchEvent(new Event("info:firebase-ready"));
