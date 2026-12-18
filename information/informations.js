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
  const INFORMATION_LOT_SIZE = 12;
  const INFORMATION_INITIAL_CARD_COUNT = INFORMATION_LOT_SIZE;
  const INFORMATION_MORE_CARD_COUNT = INFORMATION_LOT_SIZE;
  const CAROUSEL_REFRESH_MS = 8 * 60 * 1000;
  const DISPLAYED_ARTICLES_KEY = "lumesys_information_displayed_v1";
  const CAROUSEL_IMAGE_HISTORY_KEY = "lumesys_information_carousel_images_v1";
  let category = params.get("category") || "for-you";
  let articles = [];
  let currentLotArticles = [];
  let featuredArticles = [];
  let loading = false;
  let autoAdvanceArmed = true;
  let carouselItems = [];
  let carouselTimer = null;
  let carouselRefreshTimer = null;
  let carouselLoopNormalizeTimer = null;
  let carouselPaused = false;
  let carouselIndex = 0;
  let carouselPointerStart = null;
  let carouselDragged = false;
  let carouselLastUpdatedAt = 0;
  let youtubeIframeApiPromise = null;
  let visibleArticleCount = INFORMATION_INITIAL_CARD_COUNT;
  let hasMoreArticles = false;
  let previousDisplayedIds = readDisplayedArticleIds();
  let articleVisibilityObserver = null;
  const articleVisibilityTimers = new WeakMap();
  let visitorContextPromise = null;
  let visitorContextResolved = false;
  let visitorPersonalization = null;
  let visitorSessionId = "";
  const visitedCategories = new Set();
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
  let visitorGeo = window.InfoGeo && typeof window.InfoGeo.getManual === "function"
    ? window.InfoGeo.getManual()
    : null;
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
    const geo = getVisitorGeo();
    const details = Object.assign({
      articleId: String(article.id || articleKey(article)),
      category: String(article.category || ""),
      source: String(article.sourceId || article.sourceName || article.source || ""),
      region: String(geo && geo.region || article.region || ""),
      country: String(geo && geo.country || article.country || "")
    }, extra || {});
    if (window.InfoAnalytics && typeof window.InfoAnalytics.logEvent === "function") {
      window.InfoAnalytics.logEvent(action, details);
    }
    const mappedAction = action === "favorite_add" ? "save" :
      action === "article_open" ? "view" :
      action === "article_share" ? "share" :
      action === "category_ignored" ? "hide" :
      action === "category_interested" ? "follow" : "page";
    window.LumesysRecommendations?.record(mappedAction, {
      section: "informations",
      contentId: details.articleId,
      category: details.category,
      source: details.source,
      metadata: details
    });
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
      const visitorId = window.InfoFirestore && typeof window.InfoFirestore.currentVisitorId === "function"
        ? window.InfoFirestore.currentVisitorId()
        : null;
      const storageKey = DISPLAYED_ARTICLES_KEY + ":" + (visitorId || "anonymous");
      const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
      return new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch (error) {
      console.warn("Historique des actualités affichées illisible:", error.message);
      return new Set();
    }
  }

  function saveDisplayedArticleIds(ids) {
    try {
      const visitorId = window.InfoFirestore && typeof window.InfoFirestore.currentVisitorId === "function"
        ? window.InfoFirestore.currentVisitorId()
        : null;
      const storageKey = DISPLAYED_ARTICLES_KEY + ":" + (visitorId || "anonymous");
      localStorage.setItem(storageKey, JSON.stringify(ids));
    } catch (error) {
      console.warn("Historique des actualités affichées non enregistré:", error.message);
    }
  }

  function readRecentCarouselImageUrls() {
    try {
      const saved = JSON.parse(localStorage.getItem(CAROUSEL_IMAGE_HISTORY_KEY) || "[]");
      return new Set(Array.isArray(saved)
        ? saved.map((url) => safeUrl(url).toLowerCase()).filter(Boolean)
        : []);
    } catch (error) {
      console.warn("Historique des images du carrousel illisible:", error.message);
      return new Set();
    }
  }

  function saveRecentCarouselImageUrls(items) {
    const imageUrls = items
      .map((article) => safeUrl(article.image).toLowerCase())
      .filter(Boolean);
    if (!imageUrls.length) return;
    try {
      localStorage.setItem(
        CAROUSEL_IMAGE_HISTORY_KEY,
        JSON.stringify(imageUrls.slice(-CAROUSEL_COUNT))
      );
    } catch (error) {
      console.warn("Historique des images du carrousel non enregistré:", error.message);
    }
  }

  function readPreviousCarouselArticleIds() {
    const history = Array.from(previousDisplayedIds);
    const visibleStart = Math.max(0, history.length - INFORMATION_LOT_SIZE);
    const carouselStart = Math.max(0, visibleStart - CAROUSEL_COUNT);
    return new Set(history.slice(carouselStart, visibleStart));
  }

  function publishPreferences(recordChanges) {
    const previous = new Set(getPreferences().interests || []);
    const prefs = getPreferences();
    prefs.interests = Array.from(document.querySelectorAll(".information-preferences input:checked"), (input) => input.value);
    if (visitorPersonalization && visitorPersonalization.authenticated &&
        window.InfoFirestore && typeof window.InfoFirestore.saveVisitorProfile === "function") {
      visitorPersonalization.interests = prefs.interests.slice();
      window.InfoFirestore.saveVisitorProfile(visitorPersonalization.visitorId, {
        interests: prefs.interests
      }).catch((error) => console.warn("Enregistrement des préférences Information impossible:", error));
    } else if (storage) {
      storage.savePreferences(prefs);
    }
    if (recordChanges !== false && window.InfoAnalytics && typeof window.InfoAnalytics.logEvent === "function") {
      prefs.interests.forEach((interest) => {
        if (!previous.has(interest)) window.InfoAnalytics.logEvent("category_interested", { category: interest });
      });
      previous.forEach((interest) => {
        if (!prefs.interests.includes(interest)) window.InfoAnalytics.logEvent("category_ignored", { category: interest });
      });
    }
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

  function articleTopicKeys(article) {
    return Array.from(new Set([
      article.category,
      ...(Array.isArray(article.topics) ? article.topics : [])
    ].map((topic) => String(topic || "").normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()).filter(Boolean)));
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

  function getVisitorGeo() {
    return visitorGeo && [visitorGeo.city, visitorGeo.region, visitorGeo.country, visitorGeo.countryCode].some(Boolean)
      ? visitorGeo
      : null;
  }

  function updateCardExpansionVisibility(card) {
    const button = card.querySelector(".information-card-expand");
    if (!button) return;
    const textElements = Array.from(card.querySelectorAll(".information-card-title, .information-card-description"));
    const wasExpanded = card.classList.contains("is-expanded");
    card.classList.remove("is-expanded");
    const collapsedHeights = textElements.map((element) => element.getBoundingClientRect().height);
    card.classList.add("is-expanded");
    const expandedHeights = textElements.map((element) => element.getBoundingClientRect().height);
    card.classList.toggle("is-expanded", wasExpanded);
    button.hidden = !expandedHeights.some((height, index) => height > collapsedHeights[index] + 1);
  }

  function initializeCardExpansion(card) {
    const button = card.querySelector(".information-card-expand");
    if (!button) return;
    button.addEventListener("click", () => {
      const expanded = card.classList.toggle("is-expanded");
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute("aria-label", t(
        expanded ? "informationPage.less" : "informationPage.more",
        expanded ? "Voir moins" : "Voir plus"
      ));
    });
    window.requestAnimationFrame(() => updateCardExpansionVisibility(card));
  }

  window.addEventListener("resize", () => {
    window.requestAnimationFrame(() => {
      cards.querySelectorAll(".information-card").forEach(updateCardExpansionVisibility);
    });
  });

  function formatDateTime(value) {
    const timestamp = Date.parse(value || "");
    if (!Number.isFinite(timestamp)) return "";
    return new Intl.DateTimeFormat(currentLocale(), {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(timestamp));
  }

  function formatArticleDate(article) {
    return formatDateTime(article.publishedAt || article.pubDate) || article.date || "";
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
      renderCarousel();
      render();
      status.textContent = t(
        "informationPage.translationError",
        "Traduction indisponible ; les articles restent affichés dans leur langue d’origine."
      );
      startCarouselAutoplay();
    } finally {
      if (version === translationVersion) {
        cards.style.visibility = "";
        if (carouselTrack) carouselTrack.style.visibility = "";
      }
    }
  }

  function matchesCategory(article) {
    if (category === "for-you" || category === "top") return true;
    const text = [
      article.category,
      article.region,
      article.country,
      article.eventLocation,
      article.title,
      article.description,
      ...(article.topics || [])
    ].join(" ").toLocaleLowerCase();
    if (category === "mali") {
      return /\b(mali|bamako|tombouctou|goundam|gao|kidal|mopti|sikasso|ségou)\b/i.test(text);
    }
    if (category === "africa") {
      return /\b(afrique|africa|africain|african)\b/i.test(text) ||
        Object.values(countryAliases).some((country) => text.includes(country));
    }
    return (categoryAliases[category] || []).some((alias) => text.includes(alias));
  }

  function filteredArticles() {
    const search = document.getElementById("information-search").value.trim().toLocaleLowerCase();
    const range = document.getElementById("information-date").value;
    const now = Date.now();
    const freshnessCutoff = now - 24 * 60 * 60 * 1000;
    const cutoff = range === "all" ? 0 : now - Number(range) * 86400000;
    let output = (currentLotArticles.length ? currentLotArticles : articles).filter((article) => {
      const date = Date.parse(article.publishedAt || article.pubDate || "");
      const localized = localizedArticle(article);
      const text = [localized.title, localized.description, article.sourceName, article.source].join(" ").toLocaleLowerCase();
      return matchesCategory(article) && date <= now && date >= freshnessCutoff &&
        (!search || text.includes(search)) && (!cutoff || (date && date >= cutoff));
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
      article.eventLocation,
      countryAliases[articleCountry]
    ].filter(Boolean).join(" "));
    const geo = getVisitorGeo();
    if (!geo) return 0;
    const containsPlace = (text, place) => {
      const normalizedPlace = normalizePlace(place);
      return Boolean(normalizedPlace && (` ${text} `).includes(` ${normalizedPlace} `));
    };
    if (geo.city && containsPlace(articleLocation, geo.city)) return 8;
    if (geo.region && containsPlace(articleLocation, geo.region)) return 5;
    if (geo.country && containsPlace(articleLocation, geo.country)) return 3;
    if (geo.countryCode && containsPlace(articleLocation, geo.countryCode)) return 3;
    if (article.city || article.region || article.country) return 0;
    const articleTextLocation = normalizePlace([article.title, article.description].join(" "));
    if (geo.city && containsPlace(articleTextLocation, geo.city)) return 6;
    if (geo.region && containsPlace(articleTextLocation, geo.region)) return 4;
    if (geo.country && containsPlace(articleTextLocation, geo.country)) return 2;
    return 0;
  }

  function isLocalInformationArticle(article) {
    return Boolean(getVisitorGeo()) && locationAffinity(article) > 0;
  }

  function informationArticleLocality(article) {
    if (!getVisitorGeo()) return "unknown";
    if (isLocalInformationArticle(article)) return "local";
    return hasEventCountry(article)
      ? "international"
      : "unknown";
  }

  function hasEventCountry(article) {
    return Boolean(String(article.country || article.countryCode || "").trim());
  }

  function score(article, interests) {
    const content = [article.category, ...(article.topics || []), article.title].join(" ").toLocaleLowerCase();
    const affinity = interests.reduce((sum, interest) => {
      const aliases = categoryAliases[interest] || [interest];
      return sum + (aliases.some((alias) => content.includes(alias.toLocaleLowerCase())) ? 2 : 0);
    }, 0);
    return locationAffinity(article) + affinity;
  }

  function publicationFreshnessTier(article, now) {
    const publishedAt = articlePublishedMs(article);
    if (!publishedAt || publishedAt > now) return 0;
    const ageMinutes = Math.max(0, (now - publishedAt) / 60000);
    return ageMinutes <= 15 ? 4 : ageMinutes <= 60 ? 3 : ageMinutes <= 360 ? 2 : 1;
  }

  function getRecommendationSignals() {
    const localSignals = window.InfoAnalytics && typeof window.InfoAnalytics.getInsights === "function"
      ? window.InfoAnalytics.getInsights(visitorGeo)
      : {};
    const profileSignals = visitorPersonalization || {};
    return {
      ...localSignals,
      ...profileSignals,
      interests: Array.from(new Set([
        ...(Array.isArray(localSignals.interests) ? localSignals.interests : []),
        ...(Array.isArray(profileSignals.interests) ? profileSignals.interests : [])
      ])),
      categories: Object.assign({}, localSignals.categories || {}, profileSignals.categories || {}),
      ignoredCategories: Object.assign(
        {},
        localSignals.ignoredCategories || {},
        profileSignals.ignoredCategories || {}
      ),
      sampleSize: Math.max(Number(localSignals.sampleSize) || 0, Number(profileSignals.sampleSize) || 0)
    };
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
    const topicCounts = new Map();
    const sourceCount = new Set(remaining.map(articleSourceKey)).size;
    const sourceLimit = Math.ceil(Math.min(count, remaining.length) / Math.max(1, sourceCount));
    while (selected.length < count && remaining.length) {
      const now = Date.now();
      const freshnessTiers = new Map(remaining.map((article) => [
        articleKey(article),
        publicationFreshnessTier(article, now)
      ]));
      const freshestTier = Math.max(...freshnessTiers.values());
      const freshestRemaining = remaining.filter((article) => freshnessTiers.get(articleKey(article)) === freshestTier);
      const randomRanks = new Map(remaining.map((article) => [articleKey(article), Math.random() * 1.5]));
      const balancedRemaining = freshestRemaining.filter((article) =>
        (sourceCounts.get(articleSourceKey(article)) || 0) < sourceLimit
      );
      const candidates = balancedRemaining.length ? balancedRemaining : freshestRemaining;
      candidates.sort((a, b) => {
        const sourceA = articleSourceKey(a);
        const sourceB = articleSourceKey(b);
        const scoreA = score(a, interests) + (extraScore ? extraScore(a) : 0) -
          (sourceCounts.get(sourceA) || 0) * 2 -
          articleTopicKeys(a).reduce((sum, topic) => sum + (topicCounts.get(topic) || 0) * 1.5, 0) +
          randomRanks.get(articleKey(a));
        const scoreB = score(b, interests) + (extraScore ? extraScore(b) : 0) -
          (sourceCounts.get(sourceB) || 0) * 2 -
          articleTopicKeys(b).reduce((sum, topic) => sum + (topicCounts.get(topic) || 0) * 1.5, 0) +
          randomRanks.get(articleKey(b));
        return scoreB - scoreA;
      });
      const article = candidates[0];
      remaining.splice(remaining.indexOf(article), 1);
      selected.push(article);
      const sourceId = articleSourceKey(article);
      sourceCounts.set(sourceId, (sourceCounts.get(sourceId) || 0) + 1);
      articleTopicKeys(article).forEach((topic) => {
        topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1);
      });
    }
    return selected;
  }

  function selectFeedByQuotas(source, count, interests, extraScore) {
    const targetCount = Math.min(count, source.length);
    if (!targetCount) return [];
    const hasLocation = Boolean(getVisitorGeo());
    const canApplyGeographyQuota = hasLocation && source.every(hasEventCountry);
    const targetLocal = canApplyGeographyQuota ? Math.round(targetCount * 0.7) : targetCount;
    const targetPersonalized = Math.round(targetCount * 0.7);
    const groups = { localPersonalized: [], localDiscovery: [], internationalPersonalized: [], internationalDiscovery: [] };
    const now = Date.now();
    const sourceCounts = new Map();
    const topicCounts = new Map();
    source.forEach((article) => {
      const sourceKey = articleSourceKey(article);
      sourceCounts.set(sourceKey, (sourceCounts.get(sourceKey) || 0) + 1);
      articleTopicKeys(article).forEach((topic) => {
        topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1);
      });
    });

    source.forEach((article) => {
      const local = !canApplyGeographyQuota || isLocalInformationArticle(article);
      const personalized = matchesInterests(article, interests);
      const sourceKey = articleSourceKey(article);
      const topicPenalty = articleTopicKeys(article).reduce((sum, topic) =>
        sum + Math.max(0, (topicCounts.get(topic) || 1) - 1) * 0.1, 0
      );
      const rank = publicationFreshnessTier(article, now) * 100 +
        score(article, interests) +
        (extraScore ? extraScore(article) : 0) -
        Math.max(0, (sourceCounts.get(sourceKey) || 1) - 1) * 0.1 -
        topicPenalty +
        Math.random() * 0.01;
      const item = { article, rank };
      groups[local
        ? (personalized ? "localPersonalized" : "localDiscovery")
        : (personalized ? "internationalPersonalized" : "internationalDiscovery")
      ].push(item);
    });

    Object.values(groups).forEach((group) => group.sort((a, b) => b.rank - a.rank));
    let bestPlan = null;
    const firstLocalCount = canApplyGeographyQuota ? 0 : targetCount;
    for (let localCount = firstLocalCount; localCount <= targetCount; localCount += 1) {
      for (let personalizedCount = 0; personalizedCount <= targetCount; personalizedCount += 1) {
        for (let localPersonalizedCount = 0; localPersonalizedCount <= Math.min(localCount, personalizedCount); localPersonalizedCount += 1) {
          const counts = {
            localPersonalized: localPersonalizedCount,
            localDiscovery: localCount - localPersonalizedCount,
            internationalPersonalized: personalizedCount - localPersonalizedCount,
            internationalDiscovery: targetCount - localCount - personalizedCount + localPersonalizedCount
          };
          if (Object.keys(counts).some((key) => counts[key] < 0 || counts[key] > groups[key].length)) continue;
          const deviation = (canApplyGeographyQuota ? Math.abs(localCount - targetLocal) : 0) +
            Math.abs(personalizedCount - targetPersonalized);
          const rank = Object.keys(counts).reduce((sum, key) =>
            sum + groups[key].slice(0, counts[key]).reduce((subtotal, item) => subtotal + item.rank, 0), 0
          );
          if (!bestPlan || deviation < bestPlan.deviation ||
              (deviation === bestPlan.deviation && rank > bestPlan.rank)) {
            bestPlan = { counts, deviation, rank };
          }
        }
      }
    }

    if (!bestPlan) return selectDiverse(source, targetCount, interests, extraScore);
    return Object.keys(bestPlan.counts)
      .flatMap((key) => groups[key].slice(0, bestPlan.counts[key]))
      .sort((a, b) => b.rank - a.rank)
      .map((item) => item.article);
  }

  function selectInformationLot(source) {
    const seen = new Set();
    const now = Date.now();
    const alreadySelected = new Set([
      ...previousDisplayedIds,
      ...currentLotArticles.map(articleKey),
      ...featuredArticles.map(articleKey)
    ]);
    const pool = (source || []).filter((article) => {
      const key = articleKey(article);
      const publishedAt = articlePublishedMs(article);
      return Boolean(key && article.title && publishedAt > 0 && publishedAt <= now &&
        safeUrl(article.originalUrl || article.link) && !seen.has(key) && seen.add(key));
    });
    const freshPool = pool.filter((article) => !alreadySelected.has(articleKey(article)));
    const signals = getRecommendationSignals();
    const ignored = Object.keys(signals.ignoredCategories || {}).filter((key) => signals.ignoredCategories[key] > 0);
    const candidatesPool = freshPool.length ? freshPool : pool;
    const notIgnored = candidatesPool.filter((article) => !matchesInterests(article, ignored));
    const candidates = notIgnored.length >= Math.min(INFORMATION_LOT_SIZE, candidatesPool.length)
      ? notIgnored
      : candidatesPool;
    const useAnonymousSignals = !(visitorPersonalization && visitorPersonalization.authenticated);
    const savedPreferences = useAnonymousSignals ? (getPreferences() || {}).interests : [];
    const explicitPreferences = Array.from(new Set([
      ...(Array.isArray(savedPreferences) ? savedPreferences : []),
      ...(Array.isArray(signals.interests) ? signals.interests : [])
    ]));
    const hasBehavioralSignal = Number(signals.sampleSize || 0) > 0;
    const preferences = Array.from(new Set([
      ...explicitPreferences,
      ...(hasBehavioralSignal
        ? Object.keys(signals.categories || {}).filter((key) => signals.categories[key] > 0)
        : [])
    ]));
    const targetCount = Math.min(INFORMATION_LOT_SIZE, candidates.length);
    const locallyRead = storage ? storage.getReadArticles() : [];
    const locallyReadIds = new Set(Array.isArray(locallyRead) ? locallyRead.map(String) : []);
    const selected = selectFeedByQuotas(
      candidates,
      targetCount,
      preferences,
      (article) => locallyReadIds.has(String(article.id)) ? -4 : 0
    ).slice(0, INFORMATION_LOT_SIZE);
    if (!selected.some(isPlayableInformationVideo)) {
      const videos = candidates.filter((article) =>
        isPlayableInformationVideo(article) && !alreadySelected.has(articleKey(article))
      );
      const [video] = selectFeedByQuotas(
        videos,
        1,
        preferences,
        (article) => locallyReadIds.has(String(article.id)) ? -4 : 0
      );
      if (video && selected.length) {
        const videoSource = articleSourceKey(video);
        const sameSourceIndex = selected.findIndex((article) => articleSourceKey(article) === videoSource);
        selected[sameSourceIndex >= 0 ? sameSourceIndex : selected.length - 1] = video;
      }
    }
    return selected;
  }

  function isPlayableInformationVideo(article) {
    if (!article || article.contentType !== "video" || article.platform !== "youtube") return false;
    const videoId = String(article.videoId || "");
    const originalUrl = safeUrl(article.originalUrl || article.link);
    return /^[A-Za-z0-9_-]{11}$/.test(videoId) &&
      Boolean(originalUrl && safeUrl(article.thumbnailUrl || article.image));
  }

  function selectFeaturedArticles(source, excludedArticles, count) {
    const excluded = new Set(excludedArticles.map(articleKey));
    const previousSlides = new Set([
      ...featuredArticles.map(articleKey),
      ...readPreviousCarouselArticleIds()
    ]);
    const previousImages = new Set([
      ...featuredArticles.map((article) => safeUrl(article.image).toLowerCase()).filter(Boolean),
      ...readRecentCarouselImageUrls()
    ]);
    const freshSelection = pickCarouselArticles(
      (source || []).filter((article) =>
        !excluded.has(articleKey(article)) &&
        !previousSlides.has(articleKey(article)) &&
        !previousImages.has(safeUrl(article.image).toLowerCase())
      ),
      count
    ).slice(0, count);
    if (freshSelection.length >= count) return freshSelection;

    const alreadySelected = new Set(freshSelection.map(articleKey));
    const alreadySelectedImages = new Set(freshSelection.map((article) =>
      safeUrl(article.image).toLowerCase()
    ));
    const fallbackSelection = pickCarouselArticles(
      (source || []).filter((article) =>
        !excluded.has(articleKey(article)) &&
        !alreadySelected.has(articleKey(article)) &&
        !alreadySelectedImages.has(safeUrl(article.image).toLowerCase())
      ),
      count - freshSelection.length
    ).slice(0, count - freshSelection.length);
    return [...freshSelection, ...fallbackSelection];
  }

  function hasUnselectedInformationArticles() {
    const selected = new Set([...currentLotArticles, ...featuredArticles].map(articleKey));
    return articles.some((article) =>
      !previousDisplayedIds.has(articleKey(article)) && !selected.has(articleKey(article))
    );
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
      card.dataset.locality = informationArticleLocality(article);
      if (article.contentType === "video") {
        card.appendChild(createInlineVideo(article, localized.title || ""));
      } else {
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
      }
      const body = document.createElement("div");
      body.className = "information-card-body";
      const meta = document.createElement("div");
      meta.className = "information-card-meta";
      const source = document.createElement("span");
      source.textContent = article.sourceName || article.source || "—";
      const dates = document.createElement("span");
      dates.className = "information-card-dates";
      const date = document.createElement("time");
      date.textContent = t("informationPage.publicationDate", {
        date: formatArticleDate(article)
      }, "Publication : {date}");
      date.dateTime = article.publishedAt || article.pubDate || "";
      const collected = document.createElement("small");
      collected.className = "information-card-collected";
      const collectedDate = formatDateTime(article.collectedAt);
      collected.textContent = collectedDate
        ? t("informationPage.collectionDate", { date: collectedDate }, "Collecte : {date}")
        : t("informationPage.collectionUnknown", {}, "Date de collecte inconnue");
      dates.append(date, collected);
      meta.append(source, dates);
      const title = document.createElement("h2");
      title.className = "information-card-title";
      title.textContent = localized.title || "";
      const description = document.createElement("p");
      description.className = "information-card-description";
      description.textContent = localized.description || "";
      const expand = document.createElement("button");
      expand.type = "button";
      expand.className = "information-card-expand";
      expand.setAttribute("aria-expanded", "false");
      expand.setAttribute("aria-label", t("informationPage.more", "Voir plus"));
      expand.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"></path></svg>';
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
      body.append(meta, title, description, expand, actions);
      card.appendChild(body);
      cards.appendChild(card);
      initializeCardExpansion(card);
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
    status.textContent = currentLotArticles.length < INFORMATION_LOT_SIZE
      ? t(
        "informationPage.insufficientRecent",
        "Pas assez d’actualités récentes pour remplir les 12 premières cartes ; seuls les articles disponibles sont affichés."
      )
      : list.length
        ? ""
        : t("informationPage.empty", "Aucun article ne correspond à cette rubrique pour le moment.");
    const feedStatus = window.LumesysFeed && window.LumesysFeed.getStatus();
    if (!articles.length && feedStatus && (feedStatus.state === "stale" || feedStatus.state === "unavailable")) {
      status.textContent = feedStatus.message;
    }
  }

  function safeUrl(value) {
    try {
      const rawUrl = String(value || "").trim();
      if (!rawUrl) return "";
      const url = new URL(rawUrl, location.href);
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

  function loadYouTubeIframeApi() {
    if (window.YT && typeof window.YT.Player === "function") return Promise.resolve(window.YT);
    if (youtubeIframeApiPromise) return youtubeIframeApiPromise;

    youtubeIframeApiPromise = new Promise((resolve, reject) => {
      const previousCallback = window.onYouTubeIframeAPIReady;
      const readyCallback = function () {
        window.onYouTubeIframeAPIReady = previousCallback;
        try {
          if (typeof previousCallback === "function") previousCallback.call(window);
        } finally {
          if (window.YT && typeof window.YT.Player === "function") resolve(window.YT);
          else reject(new Error("Le lecteur YouTube officiel n’est pas disponible."));
        }
      };
      window.onYouTubeIframeAPIReady = readyCallback;

      const existingScript = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
      if (existingScript) return;
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.addEventListener("error", () => {
        if (window.onYouTubeIframeAPIReady === readyCallback) {
          window.onYouTubeIframeAPIReady = previousCallback;
        }
        youtubeIframeApiPromise = null;
        reject(new Error("Impossible de charger le lecteur YouTube officiel."));
      }, { once: true });
      document.head.appendChild(script);
    });

    return youtubeIframeApiPromise;
  }

  function setStrictReferrerPolicy() {
    let meta = document.querySelector('meta[name="referrer"]');
    const created = !meta;
    const previousContent = meta && meta.content;
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "referrer";
      document.head.appendChild(meta);
    }
    meta.content = "strict-origin-when-cross-origin";
    return () => {
      if (created) meta.remove();
      else meta.content = previousContent;
    };
  }

  function createInlineVideo(article, title) {
    const media = document.createElement("div");
    media.className = "information-card-video";
    media.setAttribute("role", "group");
    media.setAttribute("aria-label", title || "Vidéo");

    const originalUrl = safeUrl(article.originalUrl || article.link);
    const showFallback = () => {
      media.replaceChildren();
      const link = document.createElement("a");
      link.className = "information-card-video-fallback";
      link.href = originalUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = t("informationPage.videoUnavailable", "Lecture indisponible — ouvrir la vidéo");
      media.appendChild(link);
    };

    if (article.platform === "direct") {
      const videoUrl = safeUrl(article.mediaUrl);
      if (!videoUrl || !/\.mp4$|\.webm$/i.test(new URL(videoUrl).pathname)) {
        showFallback();
        return media;
      }
      const video = document.createElement("video");
      video.controls = true;
      video.playsInline = true;
      video.preload = "none";
      video.src = videoUrl;
      video.title = title || "Vidéo";
      const poster = safeUrl(article.thumbnailUrl || article.image);
      if (poster) video.poster = poster;
      video.addEventListener("error", showFallback, { once: true });
      media.appendChild(video);
      return media;
    }

    const videoId = String(article.videoId || "");
    if (article.platform !== "youtube" || !/^[A-Za-z0-9_-]{11}$/.test(videoId) || !originalUrl) {
      showFallback();
      return media;
    }

    const thumbnailUrl = safeUrl(article.thumbnailUrl || article.image);
    if (thumbnailUrl) {
      const thumbnail = document.createElement("img");
      thumbnail.className = "information-card-video-thumbnail";
      thumbnail.src = thumbnailUrl;
      thumbnail.alt = title || "Aperçu de la vidéo";
      thumbnail.loading = "lazy";
      thumbnail.decoding = "async";
      media.appendChild(thumbnail);
      thumbnail.addEventListener("error", () => {
        if (thumbnail.isConnected) thumbnail.remove();
      }, { once: true });
    }

    const play = document.createElement("button");
    play.className = "information-card-video-play";
    play.type = "button";
    play.textContent = "▶";
    play.setAttribute("aria-label", t("informationPage.playVideoTitle", { title }, "Lire la vidéo : {title}"));
    play.addEventListener("click", () => {
      const playerTarget = document.createElement("div");
      playerTarget.className = "information-card-video-player";
      media.replaceChildren(playerTarget);
      let player = null;
      let readyTimer = null;
      let restoreReferrer = setStrictReferrerPolicy();
      let failed = false;
      const restorePolicy = () => {
        if (!restoreReferrer) return;
        restoreReferrer();
        restoreReferrer = null;
      };
      const fail = () => {
        if (failed) return;
        failed = true;
        if (readyTimer) window.clearTimeout(readyTimer);
        restorePolicy();
        if (player) {
          player.destroy();
          player = null;
        }
        showFallback();
      };

      readyTimer = window.setTimeout(fail, 20000);
      loadYouTubeIframeApi().then((api) => {
        if (!playerTarget.isConnected || failed) return;
        player = new api.Player(playerTarget, {
          videoId,
          playerVars: {
            autoplay: 1,
            origin: location.origin,
            playsinline: 1,
            rel: 0
          },
          events: {
            onReady(event) {
              if (readyTimer) window.clearTimeout(readyTimer);
              const iframe = event.target.getIframe();
              iframe.title = title || "Lecteur vidéo YouTube";
              iframe.loading = "lazy";
              iframe.referrerPolicy = "strict-origin-when-cross-origin";
              iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
              iframe.allowFullscreen = true;
              restorePolicy();
            },
            onError: fail
          }
        });
      }).catch(fail);
    }, { once: true });
    media.appendChild(play);
    return media;
  }

  function articlePublishedMs(article) {
    const value = Date.parse(article.publishedAt || article.pubDate || "");
    return Number.isFinite(value) ? value : 0;
  }

  function articleText(article) {
    return [
      article.title, article.description, article.category, article.region, article.country,
      article.sourceName, article.source, ...(article.topics || [])
    ].join(" ").toLocaleLowerCase();
  }

  function pickCarouselArticles(source, minCount) {
    const now = Date.now();
    const seen = new Set();
    const seenImages = new Set();
    const pool = (source || []).filter((article) => {
      if (article.contentType === "video") return false;
      const key = articleKey(article);
      const imageUrl = safeUrl(article.image);
      const imageKey = imageUrl.toLowerCase();
      if (!key || seen.has(key) || !imageUrl || seenImages.has(imageKey)) return false;
      const publishedAt = articlePublishedMs(article);
      if (!article.title || publishedAt <= 0 || publishedAt > now ||
          !safeUrl(article.originalUrl || article.link)) return false;
      seen.add(key);
      seenImages.add(imageKey);
      return true;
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
    const localPool = pool.filter((item) => isLocalInformationArticle(item.article));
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

    while (selected.length < Math.min(targetCount, localPool.length)) {
      const remainingLocal = localPool.filter((item) => !selectedKeys.has(articleKey(item.article)));
      const balancedLocal = remainingLocal.filter((item) =>
        (sourceCounts.get(articleSourceKey(item.article)) || 0) < sourceLimit
      );
      const canBalance = balancedLocal.length > 0;
      add((canBalance ? balancedLocal : remainingLocal)[0], !canBalance);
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
    const selection = featuredArticles;
    if (selection.length) saveRecentCarouselImageUrls(selection);
    carousel.classList.toggle("is-empty", selection.length === 0);
    carouselItems = selection;
    carouselIndex = 0;
    const showCarouselControls = selection.length > 1;
    if (carouselPrev) carouselPrev.hidden = !showCarouselControls;
    if (carouselNext) carouselNext.hidden = !showCarouselControls;
    if (carouselPause) carouselPause.hidden = !showCarouselControls;
    if (carouselLoopNormalizeTimer) {
      window.clearTimeout(carouselLoopNormalizeTimer);
      carouselLoopNormalizeTimer = null;
    }
    carouselTrack.replaceChildren();
    carouselTrack.scrollLeft = 0;
    if (carouselIndicators) carouselIndicators.replaceChildren();

    if (!selection.length) {
      const empty = document.createElement("div");
      empty.className = "info-carousel-placeholder";
      empty.textContent = t("informationPage.carouselEmpty", "Les actualités essentielles apparaîtront ici dès qu’elles seront disponibles.");
      carouselTrack.appendChild(empty);
      const feedStatus = window.LumesysFeed && window.LumesysFeed.getStatus();
      if (carouselUpdated) carouselUpdated.textContent = feedStatus && feedStatus.message || "";
      return;
    }

    selection.forEach((article, index) => {
      const localized = localizedArticle(article);
      const card = document.createElement("article");
      card.className = "info-hero-slide";
      card.dataset.articleId = article.id || "";
      card.dataset.carouselIndex = String(index);
      card.dataset.locality = informationArticleLocality(article);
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
      const collectedDate = formatDateTime(article.collectedAt);
      meta.textContent = [
        article.sourceName || article.source || "",
        t("informationPage.publicationDate", { date: formatArticleDate(article) }, "Publication : {date}"),
        collectedDate
          ? t("informationPage.collectionDate", { date: collectedDate }, "Collecte : {date}")
          : t("informationPage.collectionUnknown", {}, "Date de collecte inconnue")
      ].filter(Boolean).join(" · ");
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
      link.textContent = article.contentType === "video"
        ? t("informationPage.openVideo", "Ouvrir la vidéo")
        : t("newsSection.read", "Lire l'article original");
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

    if (selection.length > 1) {
      const originalSlides = Array.from(carouselTrack.children);
      carouselTrack.prepend(cloneCarouselSlide(originalSlides[originalSlides.length - 1], "last"));
      carouselTrack.appendChild(cloneCarouselSlide(originalSlides[0], "first"));
      carouselTrack.scrollLeft = originalSlides[0].offsetLeft;
    }

    if (carouselUpdated) {
      const feedStatus = window.LumesysFeed && window.LumesysFeed.getStatus();
      carouselLastUpdatedAt = feedStatus && Date.parse(feedStatus.generatedAt) || Date.now();
      carouselUpdated.textContent = feedStatus && feedStatus.message ||
        formatCarouselUpdated(new Date(carouselLastUpdatedAt));
    }
    syncCarouselIndicators();
  }

  function cloneCarouselSlide(slide, edge) {
    const clone = slide.cloneNode(true);
    clone.classList.add("info-hero-slide-clone");
    clone.dataset.carouselClone = edge;
    clone.removeAttribute("data-article-id");
    clone.setAttribute("aria-hidden", "true");
    clone.querySelectorAll("a, button, [tabindex]").forEach((element) => {
      element.setAttribute("tabindex", "-1");
    });
    return clone;
  }

  function nearestCarouselSlide() {
    if (!carouselTrack) return null;
    const cards = Array.from(carouselTrack.children);
    if (!cards.length) return null;
    const trackLeft = carouselTrack.scrollLeft;
    return cards.reduce((nearest, card) =>
      Math.abs(card.offsetLeft - trackLeft) < Math.abs(nearest.offsetLeft - trackLeft)
        ? card
        : nearest
    );
  }

  function currentCarouselArticleIndex() {
    const active = nearestCarouselSlide();
    const index = Number(active && active.dataset.carouselIndex);
    return Number.isInteger(index) ? index : carouselIndex;
  }

  function normalizeCarouselLoop() {
    if (!carouselTrack) return;
    const active = nearestCarouselSlide();
    if (!active) return;
    const index = Number(active.dataset.carouselIndex);
    if (!Number.isInteger(index)) return;
    carouselIndex = index;
    if (active.dataset.carouselClone) {
      const original = Array.from(carouselTrack.children).find((card) =>
        !card.dataset.carouselClone && Number(card.dataset.carouselIndex) === index
      );
      if (original) carouselTrack.scrollLeft = original.offsetLeft;
    }
    syncCarouselIndicators();
  }

  function scrollCarouselTo(index) {
    if (!carouselTrack || !carouselItems.length) return;
    const targetIndex = (index + carouselItems.length) % carouselItems.length;
    const currentIndex = currentCarouselArticleIndex();
    const cloneEdge = targetIndex === 0 && currentIndex === carouselItems.length - 1
      ? "first"
      : targetIndex === carouselItems.length - 1 && currentIndex === 0
        ? "last"
        : "";
    const card = cloneEdge
      ? carouselTrack.querySelector(`.info-hero-slide-clone[data-carousel-clone="${cloneEdge}"]`)
      : Array.from(carouselTrack.children).find((slide) =>
        !slide.dataset.carouselClone && Number(slide.dataset.carouselIndex) === targetIndex
      );
    if (!card) return;
    carouselIndex = targetIndex;
    carouselTrack.scrollTo({ left: card.offsetLeft, behavior: "smooth" });
  }

  function syncCarouselIndicators() {
    if (!carouselTrack || !carouselIndicators) return;
    const active = nearestCarouselSlide();
    if (!active) return;
    const activeIndex = Number(active.dataset.carouselIndex);
    if (!Number.isInteger(activeIndex)) return;
    Array.from(carouselIndicators.children).forEach((dot, i) => {
      dot.classList.toggle("active", i === activeIndex);
    });
  }

  function startCarouselAutoplay() {
    stopCarouselAutoplay();
    if (carouselPaused || !carouselTrack || carouselItems.length < 2) return;
    carouselTimer = window.setInterval(() => {
      if (carouselPaused || !carouselTrack) return;
      scrollCarouselTo((currentCarouselArticleIndex() + 1) % carouselItems.length);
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

  async function waitForInfoFirestore() {
    if (window.InfoFirestore) return window.InfoFirestore;
    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        window.removeEventListener("info:firebase-ready", onReady);
        reject(new Error("Le service d’actualités n’a pas démarré."));
      }, 12000);
      function onReady() {
        window.clearTimeout(timeout);
        resolve();
      }
      window.addEventListener("info:firebase-ready", onReady, { once: true });
    });
    if (!window.InfoFirestore) throw new Error("Le service d’actualités n’est pas disponible.");
    return window.InfoFirestore;
  }

  function recordVisitorSession() {
    if (!visitorPersonalization || !visitorPersonalization.authenticated ||
        !window.InfoFirestore || typeof window.InfoFirestore.saveVisitorSession !== "function") return;
    visitedCategories.add(category);
    try {
      const key = "lumesys_information_session_v1";
      const saved = JSON.parse(sessionStorage.getItem(key) || "null");
      if (saved && saved.visitorId === visitorPersonalization.visitorId && saved.sessionId) {
        visitorSessionId = saved.sessionId;
      } else {
        visitorSessionId = "info_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem(key, JSON.stringify({
          visitorId: visitorPersonalization.visitorId,
          sessionId: visitorSessionId
        }));
      }
    } catch (error) {
      if (!visitorSessionId) {
        visitorSessionId = "info_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
      }
      console.warn("Session Information locale indisponible:", error);
    }
    window.InfoFirestore.saveVisitorSession(visitorSessionId, {
      page: "informations",
      categories: Array.from(visitedCategories),
      visitedCategories: Array.from(visitedCategories),
      startedAt: new Date().toISOString()
    }).catch((error) => console.warn("Enregistrement de la session Information impossible:", error));
  }

  async function loadVisitorContext() {
    if (visitorContextPromise) return visitorContextPromise;
    visitorContextPromise = (async () => {
      const firestore = await waitForInfoFirestore();
      let context;
      try {
        context = await firestore.getVisitorPersonalization();
      } catch (error) {
        console.warn("Personnalisation Information indisponible:", error);
        context = {
          authenticated: false,
          location: null,
          interests: [],
          categories: {},
          ignoredCategories: {},
          sampleSize: 0
        };
        try {
          const visitorId = typeof firestore.currentVisitorId === "function"
            ? firestore.currentVisitorId()
            : null;
          if (visitorId) {
            context.authenticated = true;
            context.visitorId = visitorId;
            context.location = await firestore.getProfileLocation();
          }
        } catch (locationError) {
          console.warn("Localisation du profil indisponible pour Information:", locationError);
        }
      }
      visitorPersonalization = context;
      visitorGeo = context.location || null;
      visitorContextResolved = true;
      previousDisplayedIds = readDisplayedArticleIds();
      if (context.authenticated) {
        document.querySelectorAll(".information-preferences input").forEach((input) => {
          input.checked = Array.isArray(context.interests) && context.interests.includes(input.value);
        });
        recordVisitorSession();
      }
      return context;
    })();
    try {
      return await visitorContextPromise;
    } catch (error) {
      visitorContextPromise = null;
      throw error;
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
      scrollCarouselTo((currentCarouselArticleIndex() - 1 + carouselItems.length) % carouselItems.length);
    });
    if (carouselNext) carouselNext.addEventListener("click", () => {
      scrollCarouselTo((currentCarouselArticleIndex() + 1) % carouselItems.length);
    });
    if (carouselPause) carouselPause.addEventListener("click", () => setCarouselPaused(!carouselPaused));
    carouselTrack.addEventListener("scroll", () => {
      window.requestAnimationFrame(syncCarouselIndicators);
      if (carouselLoopNormalizeTimer) window.clearTimeout(carouselLoopNormalizeTimer);
      carouselLoopNormalizeTimer = window.setTimeout(() => {
        carouselLoopNormalizeTimer = null;
        normalizeCarouselLoop();
      }, 180);
    }, { passive: true });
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
        const active = currentCarouselArticleIndex();
        const direction = drag.currentX - drag.x;
        const target = Math.abs(direction) > 35
          ? (active + (direction < 0 ? 1 : -1) + carouselItems.length) % carouselItems.length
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
      if (initial) {
        loadVisitorContext().then((context) => {
          if (!articles.length) return;
          currentLotArticles = selectInformationLot(articles);
          featuredArticles = selectFeaturedArticles(articles, currentLotArticles, CAROUSEL_COUNT);
          visibleArticleCount = INFORMATION_INITIAL_CARD_COUNT;
          hasMoreArticles = hasUnselectedInformationArticles();
          return renderLocalizedFeed();
        }).catch((error) => {
          console.warn("Personnalisation Information différée indisponible:", error);
        });
        const feed = window.LumesysFeed;
        if (!feed || typeof feed.loadInformationFeed !== "function") {
          throw new Error("Le chargeur du flux JSON n’est pas disponible.");
        }
        const todayArticles = await feed.loadInformationFeed();
        articles = [];
        articleVisitOrder.clear();
        mergeArticles(todayArticles);
        currentLotArticles = selectInformationLot(articles);
        featuredArticles = selectFeaturedArticles(articles, currentLotArticles, CAROUSEL_COUNT);
        visibleArticleCount = INFORMATION_INITIAL_CARD_COUNT;
      } else {
        const nextArticles = selectInformationLot(articles);
        if (nextArticles.length) currentLotArticles.push(...nextArticles);
        if (featuredArticles.length < CAROUSEL_COUNT) {
          featuredArticles.push(...selectFeaturedArticles(
            articles,
            [...currentLotArticles, ...featuredArticles],
            CAROUSEL_COUNT - featuredArticles.length
          ));
        }
        visibleArticleCount += INFORMATION_MORE_CARD_COUNT;
      }
      hasMoreArticles = articles.length > 0 && hasUnselectedInformationArticles();
      if (storage) storage.saveArticles(articles.slice(-300));
      await renderLocalizedFeed();
    } catch (error) {
      console.error("Chargement de Lumesys Informations impossible:", error);
      const feedStatus = window.LumesysFeed && window.LumesysFeed.getStatus();
      status.textContent = feedStatus && feedStatus.message ||
        error.message ||
        t("informationPage.error", "Impossible de charger les actualités. Réessayez.");
    } finally {
      loading = false;
      more.disabled = false;
    }
  }

  tabs.forEach((tab) => tab.addEventListener("click", () => {
    category = tab.dataset.category;
    recordVisitorSession();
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
  window.addEventListener("scroll", advanceWhenPageEnds, { passive: true });
  document.addEventListener("lumesys-language-changed", () => renderLocalizedFeed());
  initCarouselControls();
  window.addEventListener("lumesys-feed-refresh-requested", () => {
    load(true, false);
  });
  window.addEventListener("info:profile-location-changed", async () => {
    visitorContextPromise = null;
    visitorContextResolved = false;
    visitorPersonalization = null;
    visitorGeo = null;
    if (!articles.length) return;
    try {
      await loadVisitorContext();
      currentLotArticles = selectInformationLot(articles);
      featuredArticles = selectFeaturedArticles(articles, currentLotArticles, CAROUSEL_COUNT);
      visibleArticleCount = INFORMATION_INITIAL_CARD_COUNT;
      hasMoreArticles = hasUnselectedInformationArticles();
      await renderLocalizedFeed();
    } catch (error) {
      console.error("Actualisation de la personnalisation Information impossible:", error);
    }
  });
  carouselRefreshTimer = window.setInterval(refreshFeed, CAROUSEL_REFRESH_MS);
  load(true);
})();
