(function () {
  "use strict";

  const cards = document.getElementById("information-cards");
  const status = document.getElementById("information-status");
  const more = document.getElementById("information-more");
  const carousel = document.getElementById("info-carousel");
  const carouselTrack = document.getElementById("info-carousel-track");
  const carouselViewport = document.querySelector(".info-carousel-viewport");
  const carouselUpdated = document.getElementById("info-carousel-updated");
  const carouselPause = document.getElementById("info-carousel-pause");
  const carouselPrev = document.getElementById("info-carousel-prev");
  const carouselNext = document.getElementById("info-carousel-next");
  const carouselIndicators = document.getElementById("info-carousel-indicators");
  const storage = window.NewsStorage ? new window.NewsStorage() : null;
  const tabs = Array.from(document.querySelectorAll(".information-tabs [role=tab]"));
  const params = new URLSearchParams(location.search);
  const categoryAliases = { mali: ["mali"], africa: ["afrique"], world: ["monde", "international"], education: ["éducation", "education"], economy: ["économie", "economie"], technology: ["technologie", "technology"] };
  const countryAliases = {
    bdi: "burundi", bfa: "burkina faso", ben: "bénin", civ: "côte d’ivoire",
    cmr: "cameroun", cod: "république démocratique du congo", dza: "algérie",
    egy: "égypte", eth: "éthiopie", gab: "gabon", gha: "ghana", gin: "guinée",
    ken: "kenya", lbr: "libéria", mar: "maroc", mli: "mali", moz: "mozambique",
    nga: "nigeria", ner: "niger", rwa: "rwanda", sen: "sénégal", sle: "sierra leone",
    tcd: "tchad", tgo: "togo", tza: "tanzanie", uga: "ouganda", zaf: "afrique du sud"
  };
  const CAROUSEL_COUNT = 14;
  const INFORMATION_LOT_SIZE = 70;
  const INFORMATION_INITIAL_CARD_COUNT = INFORMATION_LOT_SIZE - CAROUSEL_COUNT;
  const INFORMATION_MORE_CARD_COUNT = INFORMATION_INITIAL_CARD_COUNT;
  const CAROUSEL_REFRESH_MS = 30 * 60 * 1000;
  const DISPLAYED_ARTICLES_KEY = "lumesys_information_displayed_v1";
  let category = params.get("category") || "for-you";
  let articles = [];
  let currentLotArticles = [];
  let loading = false;
  let prefetchedPage = null;
  let prefetchPromise = null;
  let autoAdvanceArmed = true;
  let lastLotUsedFresh = false;
  let carouselItems = [];
  let carouselTimer = null;
  let carouselRefreshTimer = null;
  let carouselPaused = false;
  let carouselIndex = 0;
  let carouselPointerStart = null;
  let carouselDragged = false;
  let carouselLastUpdatedAt = 0;
  let visibleArticleCount = INFORMATION_INITIAL_CARD_COUNT;
  let hasMoreArticles = false;
  let previousDisplayedIds = readDisplayedArticleIds();
  let articleVisibilityObserver = null;
  const articleVisibilityTimers = new WeakMap();
  const TRANSLATION_CACHE_KEY = "lumesys_info_translation_v1";
  function readTranslationCache() {
    try { return JSON.parse(localStorage.getItem(TRANSLATION_CACHE_KEY) || "{}"); } catch (_) { return {}; }
  }
  function writeTranslationCache(cache) {
    try { localStorage.setItem(TRANSLATION_CACHE_KEY, JSON.stringify(cache)); } catch (_) {}
  }
  async function translateText(text, target) {
    const value = String(text || "").trim();
    if (!value || !target || target === "fr") return value;
    const cache = readTranslationCache();
    const key = target + "::" + value;
    if (typeof cache[key] === "string" && cache[key].trim()) return cache[key];
    if (!navigator.onLine) return value;
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(function () { controller.abort(); }, 4000);
      const url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" +
        encodeURIComponent(target) + "&dt=t&q=" + encodeURIComponent(value);
      const response = await fetch(url, { signal: controller.signal });
      window.clearTimeout(timeout);
      if (!response.ok) return value;
      const data = await response.json();
      const translated = Array.isArray(data) && Array.isArray(data[0])
        ? data[0].map(function (part) { return Array.isArray(part) ? part[0] : ""; }).join("")
        : value;
      const result = translated && translated.trim() ? translated : value;
      cache[key] = result;
      writeTranslationCache(cache);
      return result;
    } catch (_) {
      return value;
    }
  }
  let translatedArticles = new Map();
  let translatedLocale = null;
  let translationVersion = 0;
  let visitorGeo = null;
  let lastProfileSyncAt = 0;
  const articleVisitOrder = new Map();

  function t(key, params, fallback) {
    if (typeof params === "string" && fallback === undefined) {
      fallback = params;
      params = {};
    }
    if (window.LumesysI18n) return window.LumesysI18n.t(key, params || {}, fallback);
    return String(fallback || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
      params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : ""
    );
  }

  function getPreferences() {
    return storage ? storage.getPreferences() : {};
  }

  function logArticleEvent(action, article, extra) {
    if (!window.InfoAnalytics || typeof window.InfoAnalytics.logEvent !== "function") return;
    window.InfoAnalytics.logEvent(action, Object.assign({
      articleId: String(article.id || articleKey(article)),
      category: String(article.category || ""),
      source: String(article.sourceId || article.sourceName || article.source || ""),
      region: String(visitorGeo && visitorGeo.region || article.region || ""),
      country: String(visitorGeo && visitorGeo.country || article.country || "")
    }, extra || {}));
    persistRecommendationProfile();
  }

  function observeArticleImpression(element, article) {
    if (!element || !("IntersectionObserver" in window)) return;
    if (!articleVisibilityObserver) {
      articleVisibilityObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          const timer = articleVisibilityTimers.get(entry.target);
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6 && !timer) {
            articleVisibilityTimers.set(entry.target, window.setTimeout(function () {
              articleVisibilityTimers.delete(entry.target);
              if (!entry.target.isConnected) return;
              articleVisibilityObserver.unobserve(entry.target);
              const articleId = entry.target.dataset.articleId;
              const article = currentLotArticles.find(function (item) { return String(item.id) === articleId; });
              if (article) logArticleEvent("article_view", article, { durationSeconds: 2 });
            }, 2000));
          } else if ((!entry.isIntersecting || entry.intersectionRatio < 0.6) && timer) {
            window.clearTimeout(timer);
            articleVisibilityTimers.delete(entry.target);
          }
        });
      }, { threshold: [0, 0.6] });
    }
    articleVisibilityObserver.observe(element);
  }

  function articleShareUrl(article) {
    const url = safeUrl(article.originalUrl || article.link);
    if (!url) return "";
    const localized = localizedArticle(article);
    return "https://wa.me/?text=" + encodeURIComponent(
      [localized.title || article.title || "", url].filter(Boolean).join(" ")
    );
  }

  function readDisplayedArticleIds() {
    try {
      const saved = JSON.parse(localStorage.getItem(DISPLAYED_ARTICLES_KEY) || "[]");
      return new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch (error) {
      console.warn("Historique des actualités affichées illisible:", error.message);
      return new Set();
    }
  }

  function saveDisplayedArticleIds(ids) {
    try {
      localStorage.setItem(DISPLAYED_ARTICLES_KEY, JSON.stringify(ids));
    } catch (error) {
      console.warn("Historique des actualités affichées non enregistré:", error.message);
    }
  }

  function publishPreferences(recordChanges) {
    const previous = new Set(getPreferences().interests || []);
    const prefs = getPreferences();
    prefs.interests = Array.from(document.querySelectorAll(".information-preferences input:checked"), (input) => input.value);
    if (storage) storage.savePreferences(prefs);
    if (recordChanges !== false && window.InfoAnalytics && typeof window.InfoAnalytics.logEvent === "function") {
      prefs.interests.forEach((interest) => {
        if (!previous.has(interest)) window.InfoAnalytics.logEvent("category_interested", { category: interest });
      });
      previous.forEach((interest) => {
        if (!prefs.interests.includes(interest)) window.InfoAnalytics.logEvent("category_ignored", { category: interest });
      });
    }
    persistRecommendationProfile();
    render();
  }

  function articleKey(article) {
    const rawUrl = String(article.originalUrl || article.link || "").trim();
    if (!rawUrl) return String(article.id || "");
    try {
      const url = new URL(rawUrl);
      url.hash = "";
      Array.from(url.searchParams.keys()).forEach((key) => {
        if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key)) url.searchParams.delete(key);
      });
      url.searchParams.sort();
      if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
      return url.href.toLowerCase();
    } catch (error) {
      return rawUrl.toLowerCase();
    }
  }

  function articleSourceKey(article) {
    const sourceUrl = String(article.sourceUrl || "").trim();
    if (sourceUrl) {
      try {
        return new URL(sourceUrl).hostname.replace(/^www\./i, "").toLocaleLowerCase();
      } catch (error) {
        console.warn("URL de média invalide:", error.message);
      }
    }
    return String(article.sourceName || article.source || article.sourceId || "unknown")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim() || "unknown";
  }

  function mergeArticles(incoming) {
    const indexes = new Map(articles.map((article, index) => [articleKey(article), index]));
    (incoming || []).forEach((article) => {
      const key = articleKey(article);
      if (!key) return;
      if (indexes.has(key)) {
        Object.assign(articles[indexes.get(key)], article);
      } else {
        indexes.set(key, articles.length);
        articles.push(article);
      }
      if (!articleVisitOrder.has(key)) articleVisitOrder.set(key, Math.random());
    });
  }

  function localizedArticle(article) {
    return translatedArticles.get(articleKey(article)) || article;
  }

  function currentLocale() {
    return window.LumesysI18n ? window.LumesysI18n.getLocale() : "fr";
  }

  function formatArticleDate(article) {
    const publishedAt = Date.parse(article.publishedAt || article.pubDate || "");
    if (Number.isFinite(publishedAt)) {
      return new Intl.DateTimeFormat(currentLocale(), {
        day: "numeric",
        month: "long",
        year: "numeric"
      }).format(new Date(publishedAt));
    }
    return article.date || "";
  }

  async function renderLocalizedFeed() {
    if (window.LumesysI18n && window.LumesysI18n.ready) {
      await window.LumesysI18n.ready;
    }
    const version = ++translationVersion;
    const locale = currentLocale();
    translatedLocale = null;
    stopCarouselAutoplay();
    cards.style.visibility = "hidden";
    if (carouselTrack) carouselTrack.style.visibility = "hidden";
    status.textContent = t("informationPage.loading", "Chargement des actualités…");

    try {
      if (!window.InfoArticleTranslations) {
        throw new Error("Le service de traduction des actualités est indisponible.");
      }
      const localized = await window.InfoArticleTranslations.translateArticles(
        currentLotArticles.length ? currentLotArticles : articles,
        locale
      );
      if (version !== translationVersion) return;
      translatedArticles = new Map(localized.map((article) => [articleKey(article), article]));
      translatedLocale = locale;
      renderCarousel();
      render();
      if (carouselPause) {
        carouselPause.textContent = carouselPaused
          ? t("informationPage.carouselPlay", "Reprendre")
          : t("informationPage.carouselPause", "Pause");
        carouselPause.setAttribute("aria-pressed", String(carouselPaused));
      }
      startCarouselAutoplay();
    } catch (error) {
      console.error("Traduction des actualités impossible:", error);
      if (version !== translationVersion) return;
      translatedArticles.clear();
      translatedLocale = locale;
      carouselItems = [];
      cards.replaceChildren();
      if (carouselTrack) carouselTrack.replaceChildren();
      if (carouselIndicators) carouselIndicators.replaceChildren();
      status.textContent = t("informationPage.translationError", "Impossible de traduire les actualités pour le moment. Réessayez.");
    } finally {
      if (version === translationVersion) {
        cards.style.visibility = "";
        if (carouselTrack) carouselTrack.style.visibility = "";
      }
    }
  }

  function matchesCategory(article) {
    if (category === "for-you" || category === "top") return true;
    const text = [article.category, article.region, article.country, ...(article.topics || [])].join(" ").toLocaleLowerCase();
    return (categoryAliases[category] || []).some((alias) => text.includes(alias));
  }

  function filteredArticles() {
    const search = document.getElementById("information-search").value.trim().toLocaleLowerCase();
    const range = document.getElementById("information-date").value;
    const cutoff = range === "all" ? 0 : Date.now() - Number(range) * 86400000;
    let output = (currentLotArticles.length ? currentLotArticles : articles).filter((article) => {
      const date = Date.parse(article.publishedAt || article.pubDate || "");
      const localized = localizedArticle(article);
      const text = [localized.title, localized.description, article.sourceName, article.source].join(" ").toLocaleLowerCase();
      return matchesCategory(article) && (!search || text.includes(search)) && (!cutoff || (date && date >= cutoff));
    });
    if (category === "for-you") {
      const interests = getPreferences().interests || [];
      output = selectDiverse(
        output,
        output.length,
        interests,
        (article) => (articleVisitOrder.get(articleKey(article)) || 0) * 2
      );
    } else if (category === "top") {
      output.sort((a, b) => {
        const rankA = Number.isFinite(a.featuredRank) ? a.featuredRank : Number.MAX_SAFE_INTEGER;
        const rankB = Number.isFinite(b.featuredRank) ? b.featuredRank : Number.MAX_SAFE_INTEGER;
        return rankA - rankB;
      });
    }
    return output;
  }

  function locationAffinity(article) {
    const normalizePlace = (value) => String(value || "").normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const articleCountry = String(article.country || "").toLocaleLowerCase();
    const articleLocation = normalizePlace([
      article.city,
      article.region,
      article.country,
      countryAliases[articleCountry]
    ].filter(Boolean).join(" "));
    if (!visitorGeo) return 0;
    const containsPlace = (text, place) => {
      const normalizedPlace = normalizePlace(place);
      return Boolean(normalizedPlace && (` ${text} `).includes(` ${normalizedPlace} `));
    };
    if (visitorGeo.city && containsPlace(articleLocation, visitorGeo.city)) return 8;
    if (visitorGeo.region && containsPlace(articleLocation, visitorGeo.region)) return 5;
    if (visitorGeo.country && containsPlace(articleLocation, visitorGeo.country)) return 3;
    if (visitorGeo.countryCode && containsPlace(articleLocation, visitorGeo.countryCode)) return 3;
    if (article.city || article.region || article.country) return 0;
    const articleTextLocation = normalizePlace([article.title, article.description].join(" "));
    if (visitorGeo.city && containsPlace(articleTextLocation, visitorGeo.city)) return 6;
    if (visitorGeo.region && containsPlace(articleTextLocation, visitorGeo.region)) return 4;
    if (visitorGeo.country && containsPlace(articleTextLocation, visitorGeo.country)) return 2;
    return 0;
  }

  function score(article, interests) {
    const content = [article.category, ...(article.topics || []), article.title].join(" ").toLocaleLowerCase();
    const affinity = interests.reduce((sum, interest) => {
      const aliases = categoryAliases[interest] || [interest];
      return sum + (aliases.some((alias) => content.includes(alias.toLocaleLowerCase())) ? 2 : 0);
    }, 0);
    const publishedAt = Date.parse(article.publishedAt || article.pubDate || "");
    const age = Number.isFinite(publishedAt) && publishedAt > 0
      ? Math.max(0, Date.now() - publishedAt)
      : 30 * 86400000;
    return locationAffinity(article) + affinity - age / 86400000 / 30;
  }

  function getRecommendationSignals() {
    if (!window.InfoAnalytics || typeof window.InfoAnalytics.getInsights !== "function") {
      return { sampleSize: 0, categories: {} };
    }
    return window.InfoAnalytics.getInsights(visitorGeo || {});
  }

  function persistRecommendationProfile() {
    const now = Date.now();
    if (!window.InfoFirestore || typeof window.InfoFirestore.currentVisitorId !== "function" ||
      typeof window.InfoFirestore.saveVisitorProfile !== "function" || now - lastProfileSyncAt < 300000) return;
    const visitorId = window.InfoFirestore.currentVisitorId();
    const signals = getRecommendationSignals();
    if (!visitorId || Number(signals.sampleSize || 0) < 8) return;
    const interests = Object.entries(signals.categories || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map((entry) => entry[0]);
    lastProfileSyncAt = now;
    window.InfoFirestore.saveVisitorProfile(visitorId, {
      informationInterests: interests,
      informationPreferencesUpdatedAt: new Date(now).toISOString()
    }).catch((error) => console.warn("Enregistrement des préférences Information impossible:", error));
  }

  function matchesInterests(article, interests) {
    if (!interests.length) return false;
    const content = articleText(article);
    return interests.some((interest) => {
      const aliases = categoryAliases[interest] || [interest];
      return aliases.some((alias) => content.includes(String(alias).toLocaleLowerCase()));
    });
  }

  function selectDiverse(source, count, interests, extraScore) {
    const remaining = source.slice();
    const selected = [];
    const sourceCounts = new Map();
    const sourceCount = new Set(remaining.map(articleSourceKey)).size;
    const sourceLimit = Math.ceil(Math.min(count, remaining.length) / Math.max(1, sourceCount));
    while (selected.length < count && remaining.length) {
      const randomRanks = new Map(remaining.map((article) => [articleKey(article), Math.random() * 1.5]));
      const balancedRemaining = remaining.filter((article) =>
        (sourceCounts.get(articleSourceKey(article)) || 0) < sourceLimit
      );
      const candidates = balancedRemaining.length ? balancedRemaining : remaining;
      candidates.sort((a, b) => {
        const sourceA = articleSourceKey(a);
        const sourceB = articleSourceKey(b);
        const scoreA = score(a, interests) + (extraScore ? extraScore(a) : 0) -
          (sourceCounts.get(sourceA) || 0) * 2 + randomRanks.get(articleKey(a));
        const scoreB = score(b, interests) + (extraScore ? extraScore(b) : 0) -
          (sourceCounts.get(sourceB) || 0) * 2 + randomRanks.get(articleKey(b));
        return scoreB - scoreA;
      });
      const article = candidates[0];
      remaining.splice(remaining.indexOf(article), 1);
      selected.push(article);
      const sourceId = articleSourceKey(article);
      sourceCounts.set(sourceId, (sourceCounts.get(sourceId) || 0) + 1);
    }
    return selected;
  }

  function selectInformationLot(source) {
    const seen = new Set();
    const pool = (source || []).filter((article) => {
      const key = articleKey(article);
      return Boolean(key && article.title && safeUrl(article.originalUrl || article.link) && !seen.has(key) && seen.add(key));
    });
    const historySet = previousDisplayedIds;
    const freshPool = pool.filter((article) => !historySet.has(articleKey(article)));
    lastLotUsedFresh = freshPool.length >= INFORMATION_LOT_SIZE;
    const signals = getRecommendationSignals();
    const ignored = Object.keys(signals.ignoredCategories || {}).filter((key) => signals.ignoredCategories[key] > 0);
    const candidatesPool = freshPool.length ? freshPool : pool;
    const notIgnored = candidatesPool.filter((article) => !matchesInterests(article, ignored));
    const candidates = notIgnored.length >= Math.min(INFORMATION_LOT_SIZE, candidatesPool.length)
      ? notIgnored
      : candidatesPool;
    const explicitPreferences = getPreferences().interests || [];
    const hasBehavioralSignal = Number(signals.sampleSize || 0) >= 8;
    const preferences = Array.from(new Set([
      ...explicitPreferences,
      ...(hasBehavioralSignal
        ? Object.keys(signals.categories || {}).filter((key) => signals.categories[key] > 0)
        : [])
    ]));
    const hasLearnedPreferences = explicitPreferences.length > 0 || hasBehavioralSignal;
    const primary = hasLearnedPreferences
      ? candidates.filter((article) => matchesInterests(article, preferences))
      : candidates.filter((article) => locationAffinity(article) > 0);
    const primaryKeys = new Set(primary.map(articleKey));
    const secondary = candidates.filter((article) => !primaryKeys.has(articleKey(article)));
    const selected = selectDiverse(primary, Math.round(INFORMATION_LOT_SIZE * 0.7), preferences);
    selected.push(...selectDiverse(secondary.filter((article) =>
      !selected.some((chosen) => articleKey(chosen) === articleKey(article))
    ), INFORMATION_LOT_SIZE - selected.length, preferences));
    if (selected.length < Math.min(INFORMATION_LOT_SIZE, candidates.length)) {
      const selectedKeys = new Set(selected.map(articleKey));
      selected.push(...selectDiverse(candidates.filter((article) => !selectedKeys.has(articleKey(article))),
        Math.min(INFORMATION_LOT_SIZE, candidates.length) - selected.length, preferences));
    }
    return selected.slice(0, INFORMATION_LOT_SIZE);
  }

  function render() {
    if (translatedLocale !== currentLocale()) return;
    cards.replaceChildren();
    const featuredIds = new Set(carouselItems.map(articleKey));
    const list = filteredArticles().filter((article) => !featuredIds.has(articleKey(article)));
    const visible = list.slice(0, visibleArticleCount);
    visible.forEach((article) => {
      const localized = localizedArticle(article);
      const card = document.createElement("article");
      card.className = "information-card";
      card.dataset.articleId = String(article.id || "");
      const imageUrl = safeUrl(article.image);
      if (imageUrl) {
        const image = document.createElement("img");
        image.src = imageUrl;
        image.alt = localized.alt || localized.title || "";
        image.loading = "lazy";
        image.decoding = "async";
        image.addEventListener("error", () => {
          if (image.isConnected) image.replaceWith(createImageFallback("information-card-image-fallback"));
        }, { once: true });
        card.appendChild(image);
      } else {
        card.appendChild(createImageFallback("information-card-image-fallback"));
      }
      const body = document.createElement("div");
      body.className = "information-card-body";
      const meta = document.createElement("div");
      meta.className = "information-card-meta";
      const source = document.createElement("span");
      source.textContent = article.sourceName || article.source || "—";
      const date = document.createElement("time");
      date.textContent = formatArticleDate(article);
      date.dateTime = article.publishedAt || article.pubDate || "";
      meta.append(source, date);
      const title = document.createElement("h2");
      title.textContent = localized.title || "";
      const description = document.createElement("p");
      description.textContent = localized.description || "";
      const actions = document.createElement("div");
      actions.className = "information-card-actions";
      const originalUrl = safeUrl(article.originalUrl || article.link);
      if (originalUrl) {
        const link = document.createElement("a");
        link.href = originalUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = t("newsSection.read", "Lire l’article original");
        link.addEventListener("click", () => {
          if (storage) storage.markAsRead(article.id);
          logArticleEvent("article_open", article);
        });
        actions.appendChild(link);
      }
      const favorite = document.createElement("button");
      favorite.type = "button";
      const isFavorite = Boolean(storage && storage.isFavorite(article.id));
      favorite.textContent = isFavorite ? "♥" : "♡";
      favorite.setAttribute("aria-label", t(
        isFavorite ? "informationPage.favoriteRemove" : "informationPage.favorite",
        isFavorite ? "Retirer des favoris" : "Ajouter aux favoris"
      ));
      favorite.setAttribute("aria-pressed", String(isFavorite));
      favorite.addEventListener("click", () => {
        if (storage) {
          const added = storage.toggleFavorite(article.id);
          favorite.textContent = added ? "♥" : "♡";
          favorite.setAttribute("aria-pressed", String(added));
          favorite.setAttribute("aria-label", t(
            added ? "informationPage.favoriteRemove" : "informationPage.favorite",
            added ? "Retirer des favoris" : "Ajouter aux favoris"
          ));
          logArticleEvent(added ? "favorite_add" : "favorite_remove", article);
        }
      });
      actions.appendChild(favorite);
      const shareUrl = articleShareUrl(article);
      if (shareUrl) {
        const share = document.createElement("a");
        share.className = "information-card-share";
        share.href = shareUrl;
        share.target = "_blank";
        share.rel = "noopener noreferrer";
        share.textContent = t("informationPage.share", "Partager");
        share.addEventListener("click", () => logArticleEvent("article_share", article, {
          articleShared: true,
          sharePlatform: "whatsapp",
          shareCount: 1
        }));
        actions.appendChild(share);
      }
      body.append(meta, title, description, actions);
      card.appendChild(body);
      cards.appendChild(card);
      observeArticleImpression(card, article);
    });
    const history = new Set(previousDisplayedIds);
    [...carouselItems, ...visible].forEach((article) => {
      const key = articleKey(article);
      history.delete(key);
      history.add(key);
    });
    previousDisplayedIds = new Set(Array.from(history).slice(-280));
    saveDisplayedArticleIds(Array.from(previousDisplayedIds));
    more.hidden = !(hasMoreArticles || list.length > visibleArticleCount);
    status.textContent = list.length ? "" : t("informationPage.empty", "Aucun article ne correspond à cette rubrique pour le moment.");
  }

  function safeUrl(value) {
    try {
      const url = new URL(value, location.href);
      return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function createImageFallback(className) {
    const fallback = document.createElement("div");
    fallback.className = className;
    fallback.setAttribute("aria-hidden", "true");
    return fallback;
  }

  function articlePublishedMs(article) {
    const value = Date.parse(article.publishedAt || article.pubDate || "");
    return Number.isFinite(value) ? value : 0;
  }

  function articleText(article) {
    return [article.title, article.description, article.category, article.region, article.country, article.sourceName, article.source, ...(article.topics || [])].join(" ").toLocaleLowerCase();
  }

  function pickCarouselArticles(source, minCount) {
    const now = Date.now();
    const seen = new Set();
    const pool = (source || []).filter((article) => {
      const key = articleKey(article);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return Boolean(article.title) && Boolean(safeUrl(article.originalUrl || article.link));
    }).map((article) => {
      const text = articleText(article);
      const ageHours = Math.max(0, (now - articlePublishedMs(article)) / 3600000);
      const freshness = Math.max(0, 72 - ageHours) / 72;
      const important = /urgent|crise|guerre|paix|election|président|gouvernement|sécurité|économie|inflation|santé|climat|éducation|technolog|innovation|onu|ua|cedeao|afrique|mali/i.test(text) ? 0.8 : 0;
      const hasImage = safeUrl(article.image) ? 0.4 : 0;
      const localAffinity = locationAffinity(article);
      return { article, score: freshness * 3 + important + hasImage + localAffinity + Math.random() * 1.8, text };
    }).sort((a, b) => b.score - a.score || articlePublishedMs(b.article) - articlePublishedMs(a.article));

    const selected = [];
    const selectedKeys = new Set();
    const sourceCounts = new Map();
    const targetCount = Math.min(Math.max(minCount, CAROUSEL_COUNT), pool.length);
    const sourceCount = new Set(pool.map((item) => articleSourceKey(item.article))).size;
    const sourceLimit = Math.ceil(targetCount / Math.max(1, sourceCount));
    function add(item, allowSourceRepeat) {
      if (!item) return false;
      const key = articleKey(item.article);
      if (selectedKeys.has(key)) return false;
      const source = articleSourceKey(item.article);
      if (!allowSourceRepeat && (sourceCounts.get(source) || 0) >= sourceLimit) return false;
      selected.push(item);
      selectedKeys.add(key);
      sourceCounts.set(source, (sourceCounts.get(source) || 0) + 1);
      return true;
    }

    const buckets = [
      (item) => /urgent|crise|guerre|paix|election|président|sommet|accord|attaque|sanction/i.test(item.text),
      (item) => /mali|bamako|sahel/.test(item.text),
      (item) => /afrique|afric|nigeria|senegal|côte|ivoire|burkina|niger|ghana|kenya|congo|rwanda|ethiopi|tchad|guinée|cameroun/.test(item.text),
      (item) => /monde|international|world|europe|usa|united states|france|china|chine|russia|ukraine|gaza|israel|un/.test(item.text),
      (item) => /éduc|educ|school|universit|économ|econom|business|technolog|tech|numériq|digital|ia|ai/.test(item.text)
    ];
    buckets.forEach((match) => add(pool.find((item) => !selectedKeys.has(articleKey(item.article)) && match(item))));
    while (selected.length < Math.max(minCount, CAROUSEL_COUNT)) {
      const remainingPool = pool.filter((item) => !selectedKeys.has(articleKey(item.article)));
      const balancedPool = remainingPool.filter((item) =>
        (sourceCounts.get(articleSourceKey(item.article)) || 0) < sourceLimit
      );
      const canBalance = balancedPool.length > 0;
      const remaining = (canBalance ? balancedPool : remainingPool)
        .sort((a, b) => {
          const sourceA = articleSourceKey(a.article);
          const sourceB = articleSourceKey(b.article);
          return (b.score - (sourceCounts.get(sourceB) || 0) * 1.4) -
            (a.score - (sourceCounts.get(sourceA) || 0) * 1.4);
        });
      if (!remaining.length) break;
      const next = remaining[0];
      add(next, !canBalance);
    }
    return selected.slice(0, Math.max(minCount, CAROUSEL_COUNT)).map((item) => item.article);
  }

  function formatCarouselUpdated(date) {
    const value = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(value.getTime())) return "";
    const time = value.toLocaleTimeString(currentLocale(), { hour: "2-digit", minute: "2-digit" });
    return t("informationPage.carouselUpdated", { time }, "Mis à jour à {time}");
  }

  function renderCarousel() {
    if (!carousel || !carouselTrack || translatedLocale !== currentLocale()) return;
    const selection = pickCarouselArticles(currentLotArticles.length ? currentLotArticles : articles, CAROUSEL_COUNT);
    carouselItems = selection;
    carouselTrack.replaceChildren();
    if (carouselIndicators) carouselIndicators.replaceChildren();

    if (!selection.length) {
      const empty = document.createElement("div");
      empty.className = "info-carousel-placeholder";
      empty.textContent = t("informationPage.carouselEmpty", "Les actualités essentielles apparaîtront ici dès qu’elles seront disponibles.");
      carouselTrack.appendChild(empty);
      if (carouselUpdated) carouselUpdated.textContent = "";
      return;
    }

    selection.forEach((article, index) => {
      const localized = localizedArticle(article);
      const card = document.createElement("article");
      card.className = "info-hero-slide";
      card.dataset.articleId = article.id || "";
      const imageUrl = safeUrl(article.image);
      if (imageUrl) {
        const img = document.createElement("img");
        img.className = "info-hero-image";
        img.src = imageUrl;
        img.alt = localized.alt || localized.title || "";
        img.loading = index === 0 ? "eager" : "lazy";
        img.decoding = "async";
        img.addEventListener("error", () => {
          if (img.isConnected) img.replaceWith(createImageFallback("info-hero-image-fallback"));
        }, { once: true });
        card.appendChild(img);
      } else {
        card.appendChild(createImageFallback("info-hero-image-fallback"));
      }
      const body = document.createElement("div");
      body.className = "info-hero-content";
      const meta = document.createElement("p");
      meta.className = "info-hero-meta";
      meta.textContent = [article.sourceName || article.source || "", formatArticleDate(article)].filter(Boolean).join(" · ");
      const title = document.createElement("h3");
      title.className = "info-hero-title";
      title.textContent = localized.title || "";
      const summary = document.createElement("p");
      summary.className = "info-hero-summary";
      const description = String(localized.description || localized.title || "").replace(/\s+/g, " ").trim();
      const sentenceEnd = description.search(/[.!?](?:\s|$)/);
      const firstSentence = sentenceEnd > 0 ? description.slice(0, sentenceEnd + 1) : description;
      summary.textContent = firstSentence.length > 220 ? firstSentence.slice(0, 217).trimEnd() + "…" : firstSentence;
      const link = document.createElement("a");
      link.className = "info-hero-link";
      link.href = safeUrl(article.originalUrl || article.link);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = t("newsSection.read", "Lire l'article original");
      link.addEventListener("click", () => {
        if (storage) storage.markAsRead(article.id);
        logArticleEvent("article_open", article);
      });
      const actions = document.createElement("div");
      actions.className = "info-hero-actions";
      const favorite = document.createElement("button");
      favorite.type = "button";
      const isFavorite = Boolean(storage && storage.isFavorite(article.id));
      favorite.textContent = isFavorite ? "♥" : "♡";
      favorite.setAttribute("aria-label", t(
        isFavorite ? "informationPage.favoriteRemove" : "informationPage.favorite",
        isFavorite ? "Retirer des favoris" : "Ajouter aux favoris"
      ));
      favorite.setAttribute("aria-pressed", String(isFavorite));
      favorite.addEventListener("click", () => {
        if (!storage) return;
        const added = storage.toggleFavorite(article.id);
        favorite.textContent = added ? "♥" : "♡";
        favorite.setAttribute("aria-pressed", String(added));
        favorite.setAttribute("aria-label", t(
          added ? "informationPage.favoriteRemove" : "informationPage.favorite",
          added ? "Retirer des favoris" : "Ajouter aux favoris"
        ));
        logArticleEvent(added ? "favorite_add" : "favorite_remove", article);
      });
      actions.appendChild(favorite);
      const shareUrl = articleShareUrl(article);
      if (shareUrl) {
        const share = document.createElement("a");
        share.className = "info-hero-share";
        share.href = shareUrl;
        share.target = "_blank";
        share.rel = "noopener noreferrer";
        share.textContent = t("informationPage.share", "Partager");
        share.addEventListener("click", () => logArticleEvent("article_share", article, {
          articleShared: true,
          sharePlatform: "whatsapp",
          shareCount: 1
        }));
        actions.appendChild(share);
      }
      body.append(meta, title, summary, link, actions);
      card.appendChild(body);
      carouselTrack.appendChild(card);
      observeArticleImpression(card, article);

      if (carouselIndicators) {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = "info-carousel-dot" + (index === 0 ? " active" : "");
        dot.setAttribute("aria-label", t("informationPage.carouselArticle", { number: index + 1 }, "Actualité {number}"));
        dot.addEventListener("click", () => scrollCarouselTo(index));
        carouselIndicators.appendChild(dot);
      }
    });

    if (carouselUpdated) {
      carouselLastUpdatedAt = Date.now();
      carouselUpdated.textContent = formatCarouselUpdated(new Date(carouselLastUpdatedAt));
    }
    syncCarouselIndicators();
  }

  function scrollCarouselTo(index) {
    if (!carouselTrack) return;
    const card = carouselTrack.children[index];
    if (card) carouselTrack.scrollTo({ left: card.offsetLeft, behavior: "smooth" });
  }

  function syncCarouselIndicators() {
    if (!carouselTrack || !carouselIndicators) return;
    const cards = Array.from(carouselTrack.children);
    if (!cards.length) return;
    const trackLeft = carouselTrack.scrollLeft;
    let active = 0;
    let minDist = Infinity;
    cards.forEach((card, i) => {
      const dist = Math.abs(card.offsetLeft - trackLeft);
      if (dist < minDist) { minDist = dist; active = i; }
    });
    Array.from(carouselIndicators.children).forEach((dot, i) => {
      dot.classList.toggle("active", i === active);
    });
  }

  function startCarouselAutoplay() {
    stopCarouselAutoplay();
    if (carouselPaused || !carouselTrack || carouselItems.length < 2) return;
    carouselTimer = window.setInterval(() => {
      if (carouselPaused || !carouselTrack) return;
      const cards = Array.from(carouselTrack.children);
      if (cards.length < 2) return;
      const trackLeft = carouselTrack.scrollLeft;
      let active = 0;
      let minDist = Infinity;
      cards.forEach((card, i) => { const d = Math.abs(card.offsetLeft - trackLeft); if (d < minDist) { minDist = d; active = i; } });
      const next = (active + 1) % cards.length;
      scrollCarouselTo(next);
    }, 6000);
  }

  function stopCarouselAutoplay() {
    if (carouselTimer) { window.clearInterval(carouselTimer); carouselTimer = null; }
  }

  function setCarouselPaused(paused) {
    carouselPaused = paused;
    if (carouselPause) {
      carouselPause.textContent = paused ? t("informationPage.carouselPlay", "Reprendre") : t("informationPage.carouselPause", "Pause");
      carouselPause.setAttribute("aria-pressed", String(paused));
    }
    if (paused) stopCarouselAutoplay();
    else startCarouselAutoplay();
  }

  async function refreshFeed() {
    return load(true);
  }

  async function fetchNextPage() {
    if (prefetchedPage) return prefetchedPage;
    if (prefetchPromise) return prefetchPromise;
    if (!window.InfoFirestore || !hasMoreArticles) return null;
    prefetchPromise = window.InfoFirestore.loadMoreInfoArticles(
      currentLotArticles.map((article) => ({ id: article.id, originalUrl: article.originalUrl }))
    ).then((page) => {
      prefetchedPage = page;
      if (!page.articles.length) hasMoreArticles = false;
      return page;
    }).finally(() => {
      prefetchPromise = null;
    });
    return prefetchPromise;
  }

  function prefetchNearPageEnd() {
    if (!hasMoreArticles || loading || prefetchedPage || prefetchPromise) return;
    const pageHeight = document.documentElement.scrollHeight;
    if (window.scrollY + window.innerHeight >= pageHeight * 0.55) {
      fetchNextPage().catch((error) => {
        console.error("Préchargement du prochain lot impossible:", error);
        status.textContent = t("informationPage.error", "Impossible de charger les actualités. Réessayez.");
      });
    }
  }

  function advanceWhenPageEnds() {
    if (window.scrollY < (carousel ? carousel.offsetTop + 200 : 200)) autoAdvanceArmed = true;
    if (!hasMoreArticles || loading || !autoAdvanceArmed) return;
    const remaining = document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
    if (remaining <= 240) {
      autoAdvanceArmed = false;
      load(false, true);
    }
  }

  function initCarouselControls() {
    if (!carouselTrack) return;
    if (carouselPrev) carouselPrev.addEventListener("click", () => {
      const cards = Array.from(carouselTrack.children);
      const left = carouselTrack.scrollLeft;
      let active = 0; let min = Infinity;
      cards.forEach((c, i) => { const d = Math.abs(c.offsetLeft - left); if (d < min) { min = d; active = i; } });
      scrollCarouselTo(Math.max(0, active - 1));
    });
    if (carouselNext) carouselNext.addEventListener("click", () => {
      const cards = Array.from(carouselTrack.children);
      const left = carouselTrack.scrollLeft;
      let active = 0; let min = Infinity;
      cards.forEach((c, i) => { const d = Math.abs(c.offsetLeft - left); if (d < min) { min = d; active = i; } });
      scrollCarouselTo(Math.min(cards.length - 1, active + 1));
    });
    if (carouselPause) carouselPause.addEventListener("click", () => setCarouselPaused(!carouselPaused));
    carouselTrack.addEventListener("scroll", () => window.requestAnimationFrame(syncCarouselIndicators), { passive: true });
    carouselTrack.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      carouselPointerStart = { x: event.clientX, y: event.clientY, currentX: event.clientX, scrollLeft: carouselTrack.scrollLeft };
      carouselDragged = false;
    });
    document.addEventListener("pointermove", (event) => {
      if (!carouselPointerStart) return;
      const deltaX = event.clientX - carouselPointerStart.x;
      const deltaY = event.clientY - carouselPointerStart.y;
      carouselPointerStart.currentX = event.clientX;
      if (Math.abs(deltaX) < 5 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
      carouselDragged = true;
      carouselTrack.classList.add("is-dragging");
      carouselTrack.scrollLeft = carouselPointerStart.scrollLeft - deltaX;
      event.preventDefault();
    }, { passive: false });
    document.addEventListener("pointerup", () => {
      if (!carouselPointerStart) return;
      const drag = carouselPointerStart;
      carouselPointerStart = null;
      carouselTrack.classList.remove("is-dragging");
      if (carouselDragged) {
        const cards = Array.from(carouselTrack.children);
        let active = 0;
        let minDistance = Infinity;
        cards.forEach((card, index) => {
          const distance = Math.abs(card.offsetLeft - drag.scrollLeft);
          if (distance < minDistance) { minDistance = distance; active = index; }
        });
        const direction = drag.currentX - drag.x;
        const target = Math.abs(direction) > 35
          ? Math.max(0, Math.min(cards.length - 1, active + (direction < 0 ? 1 : -1)))
          : active;
        scrollCarouselTo(target);
        window.setTimeout(() => { carouselDragged = false; }, 0);
      }
    });
    carouselTrack.addEventListener("click", (event) => {
      if (!carouselDragged) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    carouselTrack.addEventListener("mouseenter", () => { if (!carouselPaused) stopCarouselAutoplay(); });
    carouselTrack.addEventListener("mouseleave", () => { if (!carouselPaused) startCarouselAutoplay(); });
    carouselTrack.addEventListener("focusin", () => { if (!carouselPaused) stopCarouselAutoplay(); });
    carouselTrack.addEventListener("focusout", () => { if (!carouselPaused) startCarouselAutoplay(); });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stopCarouselAutoplay();
      else if (!carouselPaused) startCarouselAutoplay();
    });
  }

  async function load(initial, automatic) {
    if (loading) return;
    if (!initial && !automatic) autoAdvanceArmed = false;
    loading = true;
    more.disabled = true;
    try {
      if (window.LumesysI18n && window.LumesysI18n.ready) await window.LumesysI18n.ready;
      if (initial || !currentLotArticles.length) status.textContent = t("informationPage.loading", "Chargement des actualités…");
      if (!window.InfoFirestore) {
        await new Promise((resolve, reject) => {
          const timeout = window.setTimeout(() => {
            window.removeEventListener("info:firebase-ready", ready);
            reject(new Error("Le service Firestore Information est indisponible."));
          }, 10000);
          function ready() {
            window.clearTimeout(timeout);
            resolve();
          }
          window.addEventListener("info:firebase-ready", ready, { once: true });
        });
      }
      if (!window.InfoFirestore) throw new Error("Le service Firestore Information est indisponible.");
      const page = initial
        ? await window.InfoFirestore.beginFeedSession()
        : await fetchNextPage();
      if (!page) {
        hasMoreArticles = false;
        render();
        return;
      }
      hasMoreArticles = Boolean(page.hasMore);
      visibleArticleCount = INFORMATION_INITIAL_CARD_COUNT;
      prefetchedPage = null;
      mergeArticles(page.articles);
      currentLotArticles = selectInformationLot(articles);
      let additionalPages = 0;
      while (initial && !lastLotUsedFresh && hasMoreArticles && additionalPages < 5) {
        const nextPage = await window.InfoFirestore.loadMoreInfoArticles(
          articles.map((article) => ({ id: article.id, originalUrl: article.originalUrl }))
        );
        if (!nextPage.articles.length) {
          hasMoreArticles = Boolean(nextPage.hasMore);
          break;
        }
        mergeArticles(nextPage.articles);
        hasMoreArticles = Boolean(nextPage.hasMore);
        currentLotArticles = selectInformationLot(articles);
        additionalPages += 1;
      }
      if (storage) storage.saveArticles(articles.slice(-300));
      await renderLocalizedFeed();
      if (!initial && automatic && carousel) {
        window.scrollTo({
          top: Math.max(0, carousel.getBoundingClientRect().top + window.scrollY - 76),
          behavior: "smooth"
        });
      }
    } catch (error) {
      console.error("Chargement de Lumesys Informations impossible:", error);
      status.textContent = t("informationPage.error", "Impossible de charger les actualités. Réessayez.");
    } finally {
      loading = false;
      more.disabled = false;
    }
  }

  function renderCachedFeed() {
    if (!storage) return;
    const cached = storage.getArticles();
    if (!cached.length) return;
    mergeArticles(cached);
    currentLotArticles = selectInformationLot(cached);
    visibleArticleCount = INFORMATION_INITIAL_CARD_COUNT;
    hasMoreArticles = true;
    renderLocalizedFeed();
  }

  tabs.forEach((tab) => tab.addEventListener("click", () => {
    category = tab.dataset.category;
    tabs.forEach((item) => item.setAttribute("aria-selected", String(item === tab)));
    const next = new URL(location.href);
    next.searchParams.set("category", category);
    history.replaceState(null, "", next);
    render();
  }));
  const activeTab = tabs.find((tab) => tab.dataset.category === category) || tabs[0];
  category = activeTab.dataset.category;
  activeTab.setAttribute("aria-selected", "true");
  tabs.filter((tab) => tab !== activeTab).forEach((tab) => tab.setAttribute("aria-selected", "false"));
  document.querySelectorAll(".information-preferences input").forEach((input) => {
    input.checked = (getPreferences().interests || []).includes(input.value);
    input.addEventListener("change", publishPreferences);
  });
  document.getElementById("reset-preferences").addEventListener("click", () => {
    document.querySelectorAll(".information-preferences input").forEach((input) => { input.checked = false; });
    publishPreferences(false);
  });
  document.getElementById("information-search").addEventListener("input", render);
  document.getElementById("information-date").addEventListener("change", render);
  more.addEventListener("click", () => load(false, false));
  window.addEventListener("scroll", () => {
    prefetchNearPageEnd();
    advanceWhenPageEnds();
  }, { passive: true });
  document.addEventListener("lumesys-language-changed", () => renderLocalizedFeed());
  initCarouselControls();
  async function resolveVisitorContext() {
    let geo = null;
    let profile = null;
    let accountLocation = null;
    try {
      if (window.InfoGeo) geo = await window.InfoGeo.resolveGeo();
    } catch (error) {
      console.warn("Priorité géographique indisponible:", error);
    }
    if (geo) {
      visitorGeo = geo;
      if (articles.length) {
        currentLotArticles = selectInformationLot(articles);
        await renderLocalizedFeed();
      }
    }
    try {
      if (window.InfoFirestore && typeof window.InfoFirestore.getVisitorProfile === "function") {
        profile = await window.InfoFirestore.getVisitorProfile();
      }
    } catch (error) {
      console.warn("Profil de recommandations Information indisponible:", error);
    }
    try {
      if (window.InfoFirestore && typeof window.InfoFirestore.getProfileLocation === "function") {
        accountLocation = await window.InfoFirestore.getProfileLocation();
      }
    } catch (error) {
      console.warn("Localisation du profil indisponible pour Information:", error);
    }
    const storedProfileLocation = profile && profile.location && typeof profile.location === "object"
      ? profile.location
      : profile || {};
    const profileLocation = accountLocation && !accountLocation.disabled
      ? accountLocation
      : storedProfileLocation;
    const profileGeo = {
      city: String(profileLocation.locationCity || profileLocation.city || ""),
      region: String(profileLocation.locationRegion || profileLocation.region || ""),
      country: String(profileLocation.locationCountry || profileLocation.country || ""),
      countryCode: String(profileLocation.locationCountryCode || profileLocation.countryCode || "")
    };
    if (profile && Array.isArray(profile.informationInterests) && storage &&
      !(getPreferences().interests || []).length) {
      const preferences = getPreferences();
      preferences.interests = profile.informationInterests.map(String);
      storage.savePreferences(preferences);
    }
    visitorGeo = accountLocation && accountLocation.disabled
      ? null
      : {
        ...(visitorGeo || {}),
        city: profileGeo.city || (visitorGeo && visitorGeo.city) || "",
        region: profileGeo.region || (visitorGeo && visitorGeo.region) || "",
        country: profileGeo.country || (visitorGeo && visitorGeo.country) || "",
        countryCode: profileGeo.countryCode || (visitorGeo && visitorGeo.countryCode) || ""
      };
    if (articles.length) {
      currentLotArticles = selectInformationLot(articles);
      await renderLocalizedFeed();
    }
  }
  if (window.InfoGeo && typeof window.InfoGeo.getCached === "function") {
    visitorGeo = window.InfoGeo.getCached();
  }
  if (!window.InfoFirestore) {
    window.addEventListener("info:firebase-ready", resolveVisitorContext, { once: true });
  }
  resolveVisitorContext();
  carouselRefreshTimer = window.setInterval(refreshFeed, CAROUSEL_REFRESH_MS);
  renderCachedFeed();
  load(true);
})();
