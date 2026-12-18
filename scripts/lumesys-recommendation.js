const LOCAL_KEY = "lumesys_recommendation_v1";
const IMPRESSIONS_KEY = "lumesys_recommendation_impressions_v1";

const WEIGHTS = Object.freeze({
  follow: 8,
  save: 5,
  complete: 5,
  view_start: 3,
  significant_view: 4,
  impression: 0,
  share: 4,
  view: 2,
  search: 2,
  filter: 2,
  page: 1,
  hide: -6
});

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value == null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn("Sauvegarde locale des recommandations impossible:", error);
  }
}

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .trim();
}

function uniqueStrings(values) {
  return [...new Set((values || []).map(normalize).filter(Boolean))];
}

function emptyProfile() {
  return {
    explicitInterests: [],
    followed: [],
    inferred: {},
    hidden: [],
    hiddenSources: [],
    preferences: {},
    maturity: 1,
    confidence: 0,
    updatedAt: 0
  };
}

function mergeProfile(base, remote) {
  if (!remote || typeof remote !== "object") return base;
  const recommendation = remote.recommendationProfile && typeof remote.recommendationProfile === "object"
    ? remote.recommendationProfile
    : {};
  return {
    explicitInterests: uniqueStrings([
      ...base.explicitInterests,
      ...categoryList(remote.informationPreferences),
      ...categoryList(remote.contentPreferences),
      ...categoryList(recommendation.explicitInterests)
    ]),
    followed: uniqueStrings([
      ...base.followed,
      ...Object.keys(remote.boursesApplications || {}),
      ...categoryList(recommendation.followed)
    ]),
    inferred: { ...base.inferred, ...(recommendation.inferred || {}) },
    hidden: uniqueStrings([...base.hidden, ...categoryList(recommendation.hidden)]),
    hiddenSources: uniqueStrings([...base.hiddenSources, ...categoryList(recommendation.hiddenSources)]),
    preferences: { ...base.preferences, ...(recommendation.preferences || {}) },
    maturity: Number(recommendation.maturity) || base.maturity,
    confidence: Number(recommendation.confidence) || base.confidence,
    updatedAt: Date.now()
  };
}

function categoryList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.split(",");
  if (value && typeof value === "object") return Object.keys(value).filter((key) => value[key] === true);
  return [];
}

class RecommendationEngine {
  constructor() {
    this.profile = mergeProfile(emptyProfile(), readJson(LOCAL_KEY, {}));
    this.pendingEvents = [];
    this.flushTimer = null;
    this.auth = null;
    this.db = null;
    this.ready = false;
  }

  async init() {
    try {
      const firebase = await import("../firebase/client/firebase-init.js");
      this.auth = firebase.auth;
      this.db = firebase.db;
      await this.auth.authStateReady();
      const user = this.auth.currentUser;
      if (user && !user.isAnonymous) {
        const firestore = await import("https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js");
        const snapshot = await firestore.getDoc(firestore.doc(this.db, "private_profiles", user.uid));
        if (snapshot.exists()) this.profile = mergeProfile(this.profile, snapshot.data());
        this.ready = true;
        this.saveLocal();
        window.dispatchEvent(new CustomEvent("lumesys-recommendation-ready"));
      }
    } catch (error) {
      console.warn("Personnalisation Lumesys: démarrage local uniquement.", error);
    }
  }

  saveLocal() {
    writeJson(LOCAL_KEY, this.profile);
  }

  record(action, details = {}) {
    const category = normalize(details.category || details.topic || "");
    const source = normalize(details.source || details.creator || "");
    const weight = WEIGHTS[action] || 0;
    if (category && weight !== 0) {
      this.profile.inferred[category] = Math.max(-20, Math.min(100, (this.profile.inferred[category] || 0) + weight));
    }
    if (action === "hide" && category) this.profile.hidden.push(category);
    if (action === "hideSource" && source) this.profile.hiddenSources.push(source);
    if (action === "follow" && category) this.profile.followed.push(category);
    if (action === "save" && details.contentId) {
      this.profile.preferences.likedIds = uniqueStrings([
        ...(this.profile.preferences.likedIds || []),
        details.contentId
      ]);
    }
    if ((action === "unfollow" || action === "unlike") && details.contentId) {
      this.profile.preferences.likedIds = (this.profile.preferences.likedIds || [])
        .filter((id) => id !== details.contentId);
    }
    if (action === "unfollow" && category) {
      this.profile.followed = this.profile.followed.filter((item) => item !== category);
    }
    this.profile.hidden = uniqueStrings(this.profile.hidden);
    this.profile.hiddenSources = uniqueStrings(this.profile.hiddenSources);
    this.profile.followed = uniqueStrings(this.profile.followed);
    this.updateConfidence();
    this.saveLocal();
    this.pendingEvents.push({
      uid: this.auth?.currentUser?.uid || "anonymous",
      eventType: action,
      section: normalize(details.section || ""),
      contentId: String(details.contentId || "").slice(0, 200),
      category,
      metadata: details.metadata && typeof details.metadata === "object" ? details.metadata : {},
      createdAt: new Date()
    });
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 1200);
  }

  updateConfidence() {
    const total = Object.values(this.profile.inferred).reduce((sum, value) => sum + Math.max(0, value), 0);
    const diversity = Object.values(this.profile.inferred).filter((value) => value > 0).length;
    this.profile.confidence = Math.min(1, (total / 160) * 0.7 + (diversity / 12) * 0.3);
    this.profile.maturity = this.profile.confidence < 0.12 ? 1 :
      this.profile.confidence < 0.35 ? 2 :
      this.profile.confidence < 0.65 ? 3 : 4;
  }

  async flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (!this.pendingEvents.length) return;
    const batch = this.pendingEvents.splice(0, 50);
    try {
      if (!this.auth?.currentUser || this.auth.currentUser.isAnonymous || !this.db) return;
      const firestore = await import("https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js");
      const user = this.auth.currentUser;
      await Promise.all(batch.map((event) => firestore.addDoc(
        firestore.collection(this.db, "private_profiles", user.uid, "activity_events"),
        { ...event, uid: user.uid, createdAt: firestore.serverTimestamp() }
      )));
      await firestore.setDoc(
        firestore.doc(this.db, "private_profiles", user.uid),
        { recommendationProfile: this.profile, profileUpdatedAt: firestore.serverTimestamp() },
        { merge: true }
      );
    } catch (error) {
      this.pendingEvents.unshift(...batch);
      console.warn("Lot d’événements de recommandation différé:", error);
    }
  }

  scoreItem(item) {
    const categories = uniqueStrings([
      item.category,
      item.categoryName,
      item.genre,
      ...(item.tags || [])
    ]);
    const source = normalize(item.sourceChannel || item.source || item.creator || "");
    let score = 0;
    for (const category of categories) {
      if (this.profile.explicitInterests.includes(category)) score += 8;
      if (this.profile.followed.includes(category)) score += 10;
      score += Math.max(0, Number(this.profile.inferred[category] || 0)) * 0.12;
      if (this.profile.hidden.includes(category)) score -= 12;
    }
    if (source && this.profile.hiddenSources.includes(source)) score -= 14;

    const freshness = Number(item.year || 0);
    if (freshness >= 2024) score += 2;
    if (item.availability === "disponible") score += 2;
    if (item.playbackStatus === "verified") score += 3;

    const impressions = readJson(IMPRESSIONS_KEY, {});
    const key = normalize(item.canonicalKey || item.id || item.videoId || item.url);
    const impression = impressions[key];
    if (impression) {
      const age = Date.now() - Number(impression.last || 0);
      if (age < 10 * 60 * 1000) score -= 18;
      else if (age < 60 * 60 * 1000) score -= 8;
      if (impression.seen) score -= Math.min(8, Number(impression.seen));
    }
    return score;
  }

  rank(items, options = {}) {
    const contextCategory = normalize(options.category || "");
    const now = Date.now();
    const scored = items.map((item, index) => ({
      item,
      index,
      score: this.scoreItem(item) + (contextCategory && normalize(item.category) === contextCategory ? 6 : 0),
      jitter: Math.random() * (this.profile.maturity <= 2 ? 6 : 3)
    }));
    scored.sort((a, b) => (b.score + b.jitter) - (a.score + a.jitter) || a.index - b.index);

    const selected = [];
    const sourceCounts = {};
    const categoryCounts = {};
    const diverseCategoryBuckets = new Map();
    for (const candidate of scored) {
      const item = candidate.item;
      const category = normalize(item.category || item.genre || "other");
      if (!diverseCategoryBuckets.has(category)) diverseCategoryBuckets.set(category, []);
      diverseCategoryBuckets.get(category).push(candidate);
    }

    const categoryNames = [...diverseCategoryBuckets.keys()];
    const preferredCategoryNames = categoryNames
      .map((category) => ({
        category,
        interest: category === contextCategory ? 20 : Math.max(0, Number(this.profile.inferred[category] || 0))
      }))
      .sort((a, b) => b.interest - a.interest || categoryNames.indexOf(a.category) - categoryNames.indexOf(b.category))
      .map((entry) => entry.category);
    const interleaved = [];
    let added = true;
    while (added) {
      added = false;
      for (const category of preferredCategoryNames) {
        const bucket = diverseCategoryBuckets.get(category);
        if (bucket?.length) {
          interleaved.push(bucket.shift());
          added = true;
        }
        if (interleaved.length >= (options.limit || items.length)) break;
      }
    }

    for (const candidate of scored) {
      if (!candidate) continue;
      const sourceKey = normalize(candidate.item.sourceChannel || candidate.item.source || candidate.item.creator || "");
      if (sourceKey && (sourceCounts[sourceKey] || 0) >= 4) continue;
      const itemCategory = normalize(candidate.item.category || candidate.item.genre || "other");
      if ((categoryCounts[itemCategory] || 0) >= 1200) continue;
      if (!selected.some((selectedItem) => selectedItem === candidate.item)) {
        selected.push(candidate.item);
        if (sourceKey) sourceCounts[sourceKey] = (sourceCounts[sourceKey] || 0) + 1;
        categoryCounts[itemCategory] = (categoryCounts[itemCategory] || 0) + 1;
      }
      if (selected.length >= (options.limit || items.length)) break;
    }

    if (interleaved.length) {
      const interleavedSelected = [];
      for (const candidate of interleaved) {
        const item = candidate.item;
        if (item && !interleavedSelected.some((selectedItem) => selectedItem === item)) interleavedSelected.push(item);
        if (interleavedSelected.length >= Math.min(12, options.limit || 12)) break;
      }
      const remaining = selected.filter((item) => !interleavedSelected.includes(item));
      return [...interleavedSelected, ...remaining].slice(0, options.limit || items.length);
    }

    return selected;

    /*
    for (const candidate of scored) {
      const item = candidate.item;
      const source = normalize(item.sourceChannel || item.source || item.creator || "");
      const category = normalize(item.category || item.genre || "other");
      if (source && (sourceCounts[source] || 0) >= 4) continue;
      if ((categoryCounts[category] || 0) >= 180) continue;
      selected.push(item);
      if (source) sourceCounts[source] = (sourceCounts[source] || 0) + 1;
      categoryCounts[category] = (categoryCounts[category] || 0) + 1;
      if (selected.length >= (options.limit || 1001)) break;
    }
    void now;
    return selected;
    */
  }

  recordImpression(item) {
    const key = normalize(item.canonicalKey || item.id || item.videoId || item.url);
    if (!key) return;
    const impressions = readJson(IMPRESSIONS_KEY, {});
    const previous = impressions[key] || { seen: 0, last: 0 };
    impressions[key] = { seen: Number(previous.seen || 0) + 1, last: Date.now() };
    const keys = Object.keys(impressions);
    if (keys.length > 2500) {
      keys.sort((a, b) => Number(impressions[a].last || 0) - Number(impressions[b].last || 0));
      for (const oldKey of keys.slice(0, keys.length - 2500)) delete impressions[oldKey];
    }
    writeJson(IMPRESSIONS_KEY, impressions);
  }
}

const engine = new RecommendationEngine();
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => void engine.init(), { once: true });
} else {
  void engine.init();
}

globalThis.LumesysRecommendations = {
  engine,
  rank: (items, options) => engine.rank(items, options),
  record: (action, details) => engine.record(action, details),
  recordImpression: (item) => engine.recordImpression(item),
  follow: (category) => engine.record("follow", { category, section: "z" }),
  unfollow: (category) => engine.record("unfollow", { category, section: "z" }),
  hide: (category) => engine.record("hide", { category, section: "z" }),
  hideSource: (source) => engine.record("hideSource", { source, section: "z" }),
  getProfile: () => engine.profile,
  flush: () => engine.flush()
};
