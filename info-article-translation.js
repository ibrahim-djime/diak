(function (global) {
  "use strict";

  const CACHE_KEY = "info_article_translations_v1";
  const MAX_CACHE_ENTRIES = 600;
  const CONCURRENCY = 4;
  const FIELD_SEPARATOR = "LUMESYS_ARTICLE_FIELD_7B4F1C";

  function articleKey(article) {
    const identity = String(article.id || article.originalUrl || article.link || "");
    let hash = 2166136261;
    for (let index = 0; index < identity.length; index += 1) {
      hash ^= identity.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function sourceFields(article) {
    return [
      String(article.title || ""),
      String(article.description || ""),
      String(article.category || ""),
      String(article.region || ""),
      String(article.country || "")
    ];
  }

  function readCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
      return cached && typeof cached === "object" && !Array.isArray(cached) ? cached : {};
    } catch (error) {
      console.warn("Cache de traduction des actualités illisible:", error.message);
      return {};
    }
  }

  function writeCache(cache) {
    const entries = Object.entries(cache).sort((a, b) => b[1].savedAt - a[1].savedAt);
    const bounded = Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES));
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(bounded));
    } catch (error) {
      console.warn("Cache de traduction des actualités indisponible:", error.message);
    }
  }

  async function translateFields(fields, locale) {
    const indexes = [];
    const values = [];
    fields.forEach((value, index) => {
      if (value.trim()) {
        indexes.push(index);
        values.push(value);
      }
    });
    if (!values.length) return fields.slice();

    const text = values.join("\n" + FIELD_SEPARATOR + "\n");
    const url = new URL("https://translate.googleapis.com/translate_a/single");
    url.searchParams.set("client", "gtx");
    url.searchParams.set("sl", "auto");
    url.searchParams.set("tl", locale);
    url.searchParams.set("dt", "t");
    url.searchParams.set("q", text);

    const controller = new AbortController();
    const timeout = global.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url.href, {
        signal: controller.signal,
        credentials: "omit"
      });
      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }
      const payload = await response.json();
      if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
        throw new Error("Réponse de traduction invalide.");
      }
      const translated = payload[0]
        .map((segment) => Array.isArray(segment) && typeof segment[0] === "string" ? segment[0] : "")
        .join("");
      const translatedValues = translated.split(FIELD_SEPARATOR);
      if (translatedValues.length !== values.length) {
        throw new Error("La traduction n’a pas conservé les champs de l’article.");
      }
      const result = fields.slice();
      indexes.forEach((index, valueIndex) => {
        result[index] = translatedValues[valueIndex].trim();
      });
      return result;
    } finally {
      global.clearTimeout(timeout);
    }
  }

  async function translateOne(article, locale, cache) {
    const source = sourceFields(article);
    const key = locale + ":" + articleKey(article);
    const cached = cache[key];
    if (cached && Array.isArray(cached.source) && cached.source.length === source.length &&
        cached.source.every((value, index) => value === source[index]) &&
        Array.isArray(cached.translated) && cached.translated.length === source.length) {
      return Object.assign({}, article, {
        title: cached.translated[0],
        description: cached.translated[1],
        category: cached.translated[2],
        region: cached.translated[3],
        country: cached.translated[4],
        alt: cached.translated[0]
      });
    }

    const sourceLocale = String(article.language || "").replace("_", "-").toLowerCase();
    const targetLocale = String(locale || "fr").replace("_", "-").toLowerCase();
    const translated = sourceLocale &&
      (sourceLocale === targetLocale || sourceLocale.indexOf(targetLocale + "-") === 0)
      ? source
      : await translateFields(source, locale);
    cache[key] = { source, translated, savedAt: Date.now() };
    return Object.assign({}, article, {
      title: translated[0],
      description: translated[1],
      category: translated[2],
      region: translated[3],
      country: translated[4],
      alt: translated[0]
    });
  }

  async function translateArticles(articles, locale) {
    const selectedLocale = String(locale || "fr");
    const cache = readCache();
    const results = new Array(articles.length);
    let nextIndex = 0;

    async function worker() {
      while (nextIndex < articles.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await translateOne(articles[index], selectedLocale, cache);
      }
    }

    try {
      await Promise.all(Array.from(
        { length: Math.min(CONCURRENCY, articles.length) },
        () => worker()
      ));
    } finally {
      writeCache(cache);
    }
    return results;
  }

  global.InfoArticleTranslations = { translateArticles };
})(window);
