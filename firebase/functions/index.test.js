"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const {
  articleCategory,
  articleEventLocation,
  articleImage,
  articleRejectionReason,
  extractEventLocation,
  normalizeUrl,
  parsePublicationDate,
  stableId,
  stablePublisherId
} = require("./feed-utils");
const { buildPublicFeed, buildHomeFeed, paginateArticles, buildFeedIndex, toPublicArticle } = require("./public-feed");
const {
  articleFromItem,
  collectCatalogSources,
  collectSourceItems,
  sourceId
} = require("./collector-cli");
const { collectYouTubeSource, loadVideoSources, parseYouTubeSourceUrl } = require("./video-collector");
const {
  classifySourceFailure,
  discoverFeedUrls,
  fetchSourceFeed,
  loadSources,
  loadSourcesFromFirestore,
  mapSettledWithConcurrency,
  mapStoredSources
} = require("./source-catalog");

test("normalizeUrl removes tracking parameters and fragments", () => {
  assert.equal(
    normalizeUrl("https://example.com/story/?utm_source=feed&id=7#top"),
    "https://example.com/story?id=7"
  );
});

test("stableId is deterministic for canonical article URLs", () => {
  const first = stableId(normalizeUrl("https://example.com/story?utm_medium=rss"));
  const second = stableId(normalizeUrl("https://example.com/story"));
  assert.equal(first, second);
  assert.equal(first.length, 64);
});

test("stablePublisherId is deterministic after normalizing publisher names", () => {
  assert.equal(stablePublisherId("  Éditeur   Exemple "), stablePublisherId("éditeur exemple"));
  assert.match(stablePublisherId("Éditeur Exemple"), /^pub_[a-f0-9]{20}$/);
});

test("articleFromItem converts a recent RSS item and normalizes its URL", () => {
  const source = {
    name: "Test Publisher",
    url: "https://publisher.example/rss/",
    website: "https://publisher.example/",
    category: "Actualités",
    language: "fr"
  };
  const item = {
    title: "Actualité récente",
    link: "https://publisher.example/article/?utm_source=rss&id=7#story",
    isoDate: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    pubDate: new Date(Date.now() - 60 * 60 * 1000).toUTCString(),
    contentSnippet: "Résumé de l’article"
  };
  const article = articleFromItem(source, item);
  const expectedUrl = "https://publisher.example/article?id=7";

  assert.ok(article);
  assert.equal(article.originalUrl, expectedUrl);
  assert.equal(article.link, expectedUrl);
  assert.equal(article.id, stableId(expectedUrl));
  assert.equal(article.sourceId, sourceId(source));
  assert.equal(article.title, "Actualité récente");
  assert.equal(article.sourceName, source.name);
  assert.ok(Number.isFinite(Date.parse(article.publishedAt)));
  assert.equal(article.publishedAt, item.isoDate);
});

test("sourceId is stable for equivalent canonical source URLs", () => {
  const first = sourceId({ url: "https://publisher.example/rss/?utm_medium=feed#latest" });
  const second = sourceId({ url: "https://publisher.example/rss" });
  assert.equal(first, second);
  assert.equal(first.length, 40);
});

test("YouTube channel feed entries become stable, recent video articles", async () => {
  const channelId = "UCI3RT5PGmdi1KVp9FG_CneA";
  const videoId = "abcdefghijk";
  const publishedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
      <title>Éditeur Exemple</title>
      <link rel="alternate" href="https://www.youtube.com/channel/${channelId}"/>
      <entry>
        <id>yt:video:${videoId}</id>
        <yt:videoId>${videoId}</yt:videoId>
        <yt:channelId>${channelId}</yt:channelId>
        <title>Une université ouvre un campus</title>
        <link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/>
        <published>${publishedAt}</published>
        <media:group>
          <media:thumbnail url="https://i.ytimg.com/vi/${videoId}/hqdefault.jpg"/>
          <media:description>Résumé vidéo</media:description>
        </media:group>
      </entry>
    </feed>`;
  const source = {
    sourceId: "vidsrc_test",
    publisherId: stablePublisherId("Éditeur Exemple"),
    publisherName: "Éditeur Exemple",
    name: "Éditeur Exemple",
    url: `https://www.youtube.com/channel/${channelId}`
  };
  const fetchImpl = async () => new Response(xml, {
    status: 200,
    headers: { "content-type": "application/atom+xml" }
  });

  assert.deepEqual(parseYouTubeSourceUrl(source.url), { type: "channel_id", value: channelId });
  const result = await collectYouTubeSource(source, fetchImpl);
  assert.equal(result.articlesAccepted, 1);
  const article = result.articles[0];
  assert.equal(article.contentType, "video");
  assert.equal(article.platform, "youtube");
  assert.equal(article.videoId, videoId);
  assert.equal(article.publisherId, source.publisherId);
  assert.equal(article.url, `https://www.youtube.com/watch?v=${videoId}`);
  assert.equal(article.id, stableId(`youtube:${videoId}`));
  assert.equal(article.thumbnailUrl, `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
  assert.equal(article.publishedAt, publishedAt);
  assert.equal(article.category, "Éducation");
});

test("YouTube legacy channel redirects resolve through page metadata", async () => {
  const channelId = "UCI3RT5PGmdi1KVp9FG_CneA";
  const source = {
    sourceId: "vidsrc_legacy",
    publisherId: stablePublisherId("CBC Egypt"),
    publisherName: "CBC Egypt",
    name: "CBC Egypt",
    url: "https://www.youtube.com/@CBCEgypt"
  };
  const responses = [
    {
      ok: true,
      url: "https://www.youtube.com/cbcegypt",
      text: async () => `{"channelId":"${channelId}"}`
    },
    {
      ok: true,
      url: "",
      text: async () => `<feed xmlns="http://www.w3.org/2005/Atom"><title>CBC Egypt</title><link rel="alternate" href="https://www.youtube.com/channel/${channelId}"/></feed>`
    }
  ];
  const result = await collectYouTubeSource(source, async () => responses.shift());

  assert.equal(result.channelId, channelId);
  assert.equal(result.feedUrl, `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
  assert.equal(result.itemsAvailable, 0);
});

test("video candidate catalogue loads stable source and publisher identifiers", () => {
  const sources = loadVideoSources();
  assert.equal(sources.length, 300);
  assert.equal(new Set(sources.map((source) => source.sourceId)).size, 300);
  assert.equal(new Set(sources.map((source) => source.publisherId)).size, 300);
  assert.equal(sources[0].publisherId, stablePublisherId(sources[0].publisherName));
});

test("collectSourceItems processes every RSS item beyond the former per-source limit", () => {
  const now = Date.parse("2026-12-08T20:00:00.000Z");
  const source = {
    name: "Test Publisher",
    url: "https://publisher.example/rss",
    website: "https://publisher.example/",
    category: "Actualités",
    language: "fr"
  };
  const items = Array.from({ length: 60 }, (_, index) => ({
    title: `Article ${index}`,
    link: `https://publisher.example/article/${index}`,
    isoDate: new Date(now - index * 1000).toISOString()
  }));
  const result = collectSourceItems(source, items, now);

  assert.equal(result.itemsAvailable, 60);
  assert.equal(result.itemsProcessed, 60);
  assert.equal(result.itemsSkippedByLimit, 0);
  assert.equal(result.articles.length, 60);
});

test("article image extraction supports RSS media and embedded images safely", () => {
  assert.equal(
    articleImage({ mediaThumbnail: { $: { url: "https://images.example/story.jpg" } } }),
    "https://images.example/story.jpg"
  );
  assert.equal(
    articleImage({ contentEncoded: '<p><img src="https://images.example/story.jpg?a=1&amp;b=2"></p>' }),
    "https://images.example/story.jpg?a=1&b=2"
  );
  assert.equal(articleImage({
    enclosure: { url: "javascript:alert(1)" },
    mediaThumbnail: { $: { url: "https://images.example/fallback.jpg" } }
  }), "https://images.example/fallback.jpg");
  assert.equal(articleImage({ enclosure: { url: "javascript:alert(1)" } }), "");
  assert.equal(articleImage({
    mediaContent: [{ $: { url: "https://images.example/story-array.jpg" } }]
  }), "https://images.example/story-array.jpg");
});

test("article categories use story content and keep publisher place separate", () => {
  assert.equal(articleCategory({ title: "L'université ouvre ses portes" }), "Éducation");
  assert.equal(articleCategory({ title: "Un accord diplomatique est signé" }), "Politique");
  assert.equal(articleCategory({}, "Économie"), "Économie");
  assert.equal(articleEventLocation({ dcCoverage: "Bamako, Mali" }), "Bamako, Mali");
  assert.equal(articleEventLocation({ geoPoint: "12.6392 -8.0029" }), "12.6392 -8.0029");
});

test("publication dates without a valid non-future source timestamp are rejected", () => {
  const now = Date.parse("2026-12-04T17:00:00.000Z");
  assert.equal(parsePublicationDate("", now), null);
  assert.equal(parsePublicationDate("not-a-date", now), null);
  assert.equal(parsePublicationDate("2026-12-04T18:00:00.000Z", now), null);
  assert.equal(
    parsePublicationDate("2026-12-04T16:59:00.000Z", now).toISOString(),
    "2026-12-04T16:59:00.000Z"
  );
  assert.equal(
    parsePublicationDate("2026-12-04T17:04:00.000Z", now).toISOString(),
    "2026-12-04T17:04:00.000Z"
  );
  assert.equal(parsePublicationDate("2026-12-04T17:06:00.000Z", now), null);
});

test("article rejection reasons distinguish missing and invalid source fields", () => {
  const now = Date.parse("2026-12-07T13:00:00.000Z");
  assert.equal(articleRejectionReason({ title: " " }, now), "missing_title");
  assert.equal(articleRejectionReason({ title: "Titre" }, now), "missing_url");
  assert.equal(articleRejectionReason({
    title: "Titre",
    link: "https://example.com/article"
  }, now), "missing_publication_date");
  assert.equal(articleRejectionReason({
    title: "Titre",
    link: "https://example.com/article",
    pubDate: "invalid"
  }, now), "invalid_publication_date");
  assert.equal(articleRejectionReason({
    title: "Titre",
    link: "https://example.com/article",
    pubDate: "2026-12-07T13:06:00Z"
  }, now), "future_publication_date");
  assert.equal(articleRejectionReason({
    title: "Titre",
    link: "javascript:alert(1)",
    pubDate: "2026-12-07T12:59:00Z"
  }, now), "invalid_article_url");
});

test("the complete source catalog includes all 300 websites", () => {
  const sources = loadSources();
  assert.equal(sources.length, 300);
  assert.ok(sources.every((source) => source.website && source.url));
  assert.equal(new Set(sources.map((source) => source.url)).size, 300);
});

test("stored Firestore sources preserve website and geographic metadata", () => {
  const sources = mapStoredSources([{
    id: "stored-source",
    data: () => ({
      name: "Radio Kayes",
      url: "https://example.ml/rss.xml",
      website: "https://example.ml/",
      category: "Actualités",
      language: "fr",
      country: "Mali",
      region: "Kayes",
      isActive: true
    })
  }]);

  assert.deepEqual(sources[0], {
    name: "Radio Kayes",
    url: "https://example.ml/rss.xml",
    website: "https://example.ml/",
    feedUrl: "https://example.ml/rss.xml",
    category: "Actualités",
    language: "fr",
    country: "Mali",
    region: "Kayes",
    countryCode: "",
    city: ""
  });
  assert.equal(mapStoredSources([{ name: "Inactive", url: "https://example.ml", isActive: false }]).length, 0);
});

test("Firestore source loading merges stored overrides with the complete seed catalog", async () => {
  const fallback = [
    { name: "Seed one", url: "https://seed-one.example/feed", website: "https://seed-one.example" },
    { name: "Seed two", url: "https://seed-two.example", website: "https://seed-two.example" }
  ];
  const db = (documents) => ({
    collection: () => ({ get: async () => ({ empty: documents.length === 0, docs: documents }) })
  });

  const stored = await loadSourcesFromFirestore(db([{
    id: "source",
    data: () => ({
      name: "Stored override",
      url: "https://seed-one.example/rss.xml",
      website: "https://seed-one.example",
      isActive: true
    })
  }]), fallback, { warn() {} });
  assert.equal(stored.length, 2);
  assert.equal(stored[0].name, "Stored override");
  assert.equal(stored[1].name, "Seed two");
  assert.equal(await loadSourcesFromFirestore(db([]), fallback, { warn() {} }), fallback);
});

test("explicitly inactive Firestore sources are not restored from the seed catalog", async () => {
  const fallback = [
    { name: "Active seed", url: "https://active.example", website: "https://active.example" },
    { name: "Disabled seed", url: "https://disabled.example", website: "https://disabled.example" }
  ];
  const disabledDocument = {
    id: "disabled",
    data: () => ({
      name: "Disabled",
      url: "https://disabled.example/rss.xml",
      website: "https://disabled.example",
      isActive: false
    })
  };
  const db = {
    collection: () => ({
      get: async () => ({ empty: false, docs: [disabledDocument] })
    })
  };
  const stored = await loadSourcesFromFirestore(db, fallback, { warn() {} });

  assert.deepEqual(stored, [fallback[0]]);
});

test("RSS autodiscovery resolves same-site feed links and rejects off-site links", () => {
  const html = [
    '<link rel="alternate" type="application/rss+xml" href="/news.xml">',
    '<link rel="alternate" type="application/atom+xml" href="https://elsewhere.example/feed">'
  ].join("");

  assert.deepEqual(
    discoverFeedUrls(html, "https://publisher.example/"),
    ["https://publisher.example/news.xml"]
  );
});

test("source collection discovers and parses a feed when the catalog has only a website", async () => {
  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    return {
      ok: true,
      text: async () => url === "https://publisher.example/"
        ? '<link rel="alternate" type="application/rss+xml" href="/feed.xml">'
        : "<rss><channel><item><title>Test</title></item></channel></rss>"
    };
  };
  const parser = { parseString: async () => ({ items: [{ title: "Test" }] }) };

  const feed = await fetchSourceFeed({
    name: "Publisher",
    url: "https://publisher.example/",
    website: "https://publisher.example/",
    feedUrl: ""
  }, parser, fetchImpl);

  assert.equal(feed.items[0].title, "Test");
  assert.deepEqual(requestedUrls, [
    "https://publisher.example/",
    "https://publisher.example/feed.xml"
  ]);
});

test("source collection keeps all results ordered while limiting concurrent work", async () => {
  let active = 0;
  let maximumActive = 0;
  const results = await mapSettledWithConcurrency([0, 1, 2, 3], async (value) => {
    active++;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return value * 2;
  }, 2);

  assert.equal(maximumActive, 2);
  assert.deepEqual(results.map((result) => result.value), [0, 2, 4, 6]);
});

test("source failure causes are classified without declaring successful empty feeds dead", () => {
  assert.equal(classifySourceFailure(new Error("HTTP 403")), "blocked");
  assert.equal(classifySourceFailure(new Error("getaddrinfo ENOTFOUND example.test")), "dns");
  assert.equal(classifySourceFailure(new Error("AbortError: timed out")), "timeout");
  assert.equal(classifySourceFailure(new Error("HTTP 404")), "not_found");
  assert.equal(classifySourceFailure(new Error("Invalid XML feed")), "invalid_feed");
});

test("public feed filters to the rolling 24-hour window and keeps publisher geography separate", () => {
  const now = new Date("2026-12-07T14:00:00.000Z");
  const source = {
    name: "Publisher",
    url: "https://publisher.example/rss.xml",
    website: "https://publisher.example/",
    country: "MLI",
    region: "Mali"
  };
  const article = (id, publishedAt, eventCountry = "") => ({
    id,
    title: `Article ${id}`,
    summary: "Résumé",
    sourceId: id,
    sourceName: "Publisher",
    sourceUrl: "https://publisher.example/",
    originalUrl: `https://publisher.example/${id}`,
    publishedAt,
    collectedAt: "2026-12-07T14:00:00.000Z",
    publisherCountry: "MLI",
    publisherRegion: "Mali",
    eventCountry,
    category: "Actualités",
    language: "fr"
  });
  const collection = {
    articles: [
      article("recent", "2026-12-07T13:00:00.000Z", "Sénégal"),
      article("old", "2026-12-06T13:59:59.000Z"),
      article("future", "2026-12-07T14:00:01.000Z")
    ],
    articlesAccepted: 3,
    articlesRejected: 0,
    duplicateArticles: 0,
    sourceResults: new Map([[source.url, {
      status: "fulfilled",
      value: {
        itemsAvailable: 3,
        itemsProcessed: 3,
        articles: [article("recent", "2026-12-07T13:00:00.000Z", "Sénégal")],
        rejectedByReason: {}
      }
    }]])
  };
  const result = buildPublicFeed(collection, [source], now);
  assert.equal(result.feed.articleCount, 1);
  assert.equal(result.feed.articles[0].country, "Sénégal");
  assert.equal(result.feed.articles[0].sourceCountry, "MLI");
  assert.equal(result.report.rejectionCounts.outside_24_hour_window, 1);
  assert.equal(result.report.rejectionCounts.future_publication_date, 1);
  assert.ok(result.feedBytes < 1000000);
});

test("public video articles retain playback metadata and paginate as part of the mixed feed", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const raw = {
    id: stableId("youtube:abcdefghijk"),
    title: "Actualité en vidéo",
    summary: "Résumé",
    image: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
    originalUrl: "https://www.youtube.com/watch?v=abcdefghijk",
    sourceName: "Éditeur Exemple",
    publisherName: "Éditeur officiel",
    sourceUrl: "https://www.youtube.com/channel/UCI3RT5PGmdi1KVp9FG_CneA",
    sourceId: "vidsrc_test",
    publisherId: stablePublisherId("Éditeur Exemple"),
    publishedAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    collectedAt: now.toISOString(),
    contentType: "video",
    platform: "youtube",
    channelId: "UCI3RT5PGmdi1KVp9FG_CneA",
    channelTitle: "Éditeur Exemple",
    videoId: "abcdefghijk",
    embedUrl: "https://www.youtube.com/embed/abcdefghijk",
    thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"
  };
  const published = toPublicArticle(raw);
  assert.ok(published);
  assert.equal(published.contentType, "video");
  assert.equal(published.videoId, raw.videoId);
  assert.equal(published.publisherId, raw.publisherId);
  assert.equal(published.publisherName, raw.publisherName);
  assert.equal(published.embedUrl, raw.embedUrl);

  const directVideo = toPublicArticle({
    ...raw,
    originalUrl: "https://publisher.example/video-story",
    sourceUrl: "https://publisher.example/",
    platform: "direct",
    videoId: "",
    channelId: "",
    embedUrl: "",
    mediaUrl: "https://cdn.publisher.example/video.webm?quality=hd"
  });
  assert.equal(directVideo.platform, "direct");
  assert.equal(directVideo.mediaUrl, "https://cdn.publisher.example/video.webm?quality=hd");

  const result = buildPublicFeed({
    articles: [raw],
    articlesAccepted: 1,
    articlesRejected: 0,
    duplicateArticles: 0,
    sourceResults: new Map()
  }, [{
    name: raw.sourceName,
    sourceId: raw.sourceId,
    publisherId: raw.publisherId,
    sourceType: "youtube",
    contentTypes: ["video"],
    url: raw.sourceUrl,
    website: raw.sourceUrl
  }], now);
  const pages = paginateArticles(result.feed.articles, result.feed.generatedAt, "video-generation");
  const index = buildFeedIndex(result.feed, { articles: result.feed.articles }, pages, "video-generation");
  assert.equal(result.feed.articles.length, 1);
  assert.equal(pages.flatMap((page) => page.payload.articles)[0].videoId, raw.videoId);
  assert.deepEqual(index.contentTypes, { video: 1 });

  const mixed = buildPublicFeed({
    articles: [{
      ...raw,
      id: "written-story",
      title: "Article écrit",
      originalUrl: "https://publisher.example/written-story",
      contentType: "article",
      platform: ""
    }, raw],
    articlesAccepted: 2,
    articlesRejected: 0,
    duplicateArticles: 0,
    sourceResults: new Map()
  }, [], now);
  const mixedPages = paginateArticles(mixed.feed.articles, mixed.feed.generatedAt, "mixed-generation");
  assert.deepEqual(new Set(mixedPages.flatMap((page) => page.payload.articles.map((article) => article.contentType))),
    new Set(["article", "video"]));
});

test("video collector failure does not discard collected written articles", async () => {
  const source = {
    name: "Written Publisher",
    url: "https://publisher.example/rss.xml"
  };
  const publishedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const writtenArticle = {
    id: stableId("https://publisher.example/story"),
    title: "Written story",
    description: "Written summary",
    sourceId: "source_written",
    sourceName: source.name,
    sourceUrl: "https://publisher.example/",
    originalUrl: "https://publisher.example/story",
    publishedAt,
    collectedAt: new Date().toISOString(),
    category: "Actualités",
    language: "fr"
  };
  const result = await collectCatalogSources([source], {
    collectSource: async () => ({
      itemsAvailable: 1,
      itemsProcessed: 1,
      itemsSkippedByLimit: 0,
      articles: [writtenArticle],
      rejectedByReason: {}
    }),
    videoSources: [{
      name: "Video Publisher",
      url: "https://www.youtube.com/@publisher",
      sourceId: "source_video"
    }],
    collectVideoSources: async () => {
      throw new Error("YouTube collector unavailable");
    }
  });

  assert.deepEqual(result.articles, [writtenArticle]);
  assert.equal(result.videoCollection.sourcesFailed, 1);
  assert.equal(result.failures.at(-1).error, "YouTube collector unavailable");

  const catalogFailure = await collectCatalogSources([source], {
    collectSource: async () => ({
      itemsAvailable: 1,
      itemsProcessed: 1,
      itemsSkippedByLimit: 0,
      articles: [writtenArticle],
      rejectedByReason: {}
    }),
    videoSourceLoadError: new Error("Video source catalogue unavailable")
  });
  assert.deepEqual(catalogFailure.articles, [writtenArticle]);
  assert.equal(catalogFailure.videoCollection.catalogError, "Video source catalogue unavailable");
});

test("a written story takes precedence over a video with the same publisher and title", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const publisherId = stablePublisherId("Éditeur Exemple");
  const common = {
    title: "Même titre d’actualité",
    sourceName: "Éditeur Exemple",
    sourceUrl: "https://publisher.example/",
    sourceId: "source_test",
    publisherId,
    publishedAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    collectedAt: now.toISOString()
  };
  const written = {
    ...common,
    id: "written-story",
    originalUrl: "https://publisher.example/story",
    description: "Article écrit"
  };
  const video = {
    ...common,
    id: "video-story",
    originalUrl: "https://www.youtube.com/watch?v=abcdefghijk",
    image: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
    contentType: "video",
    platform: "youtube",
    videoId: "abcdefghijk",
    channelId: "UCI3RT5PGmdi1KVp9FG_CneA",
    embedUrl: "https://www.youtube.com/embed/abcdefghijk",
    thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"
  };

  const result = buildPublicFeed({
    articles: [written, video],
    articlesAccepted: 2,
    articlesRejected: 0,
    duplicateArticles: 0,
    sourceResults: new Map()
  }, [], now);

  assert.equal(result.feed.articleCount, 1);
  assert.equal(result.feed.articles[0].contentType, "article");
  assert.equal(result.report.rejectionCounts.duplicate_written_video_title, 1);

  const sameUrl = buildPublicFeed({
    articles: [video, { ...written, originalUrl: video.originalUrl }],
    articlesAccepted: 2,
    articlesRejected: 0,
    duplicateArticles: 0,
    sourceResults: new Map()
  }, [], now);
  assert.equal(sameUrl.feed.articles.length, 1);
  assert.equal(sameUrl.feed.articles[0].contentType, "article");
});

test("loading the collector module does not initialize Firebase Admin", () => {
  require("./collector-cli");
  assert.equal(
    Object.keys(require.cache).some((file) => file.includes(`${path.sep}firebase-admin${path.sep}`)),
    false
  );
});

test("event geography is extracted only from explicit place mentions in article text", () => {
  const extracted = extractEventLocation({
    title: "Inauguration d'un pont à Bamako",
    description: "Le président rencontre les riverains du quartier."
  });
  assert.equal(extracted.countryCode, "ML");
  assert.equal(extracted.city, "Bamako");
  assert.equal(extractEventLocation({ title: "Analyse internationale", description: "Les marchés évoluent." }), null);
});

test("home feed stays within 24 hours and has a bounded candidate list", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const articles = Array.from({ length: 100 }, (_, index) => ({
    id: String(index),
    title: `Article ${index}`,
    sourceName: `Source ${index % 10}`,
    sourceId: `source-${index % 10}`,
    publishedAt: new Date(now.getTime() - index * 10 * 60 * 1000).toISOString(),
    url: `https://example.com/${index}`
  }));
  const result = buildHomeFeed({ articles }, now, { maxArticles: 80, maxArticlesPerSource: 3 });
  assert.ok(result.payload.articleCount <= 80);
  assert.ok(result.payload.articleCount > 0);
  assert.ok(result.payload.articles.every((article) =>
    now.getTime() - Date.parse(article.publishedAt) <= 24 * 60 * 60 * 1000
  ));
});

test("home feed reserves a fresh playable video when normal ranking would omit it", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const articles = Array.from({ length: 81 }, (_, index) => ({
    id: `article-${index}`,
    title: `Article ${index}`,
    sourceName: `Source ${index}`,
    sourceId: `source-${index}`,
    publisherId: `publisher-${index}`,
    publishedAt: new Date(now.getTime() - index * 60 * 1000).toISOString(),
    url: `https://example.com/${index}`,
    contentType: "article"
  }));
  articles[80] = {
    ...articles[80],
    contentType: "video",
    platform: "youtube",
    videoId: "abcdefghijk",
    url: "https://www.youtube.com/watch?v=abcdefghijk",
    image: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
    thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"
  };

  const result = buildHomeFeed({ articles }, now, { maxArticles: 80, maxArticlesPerSource: 3 });
  assert.equal(result.payload.articleCount, 80);
  assert.equal(result.payload.articles.filter((article) => article.contentType === "video").length, 1);
  assert.equal(result.payload.articles.at(-1).videoId, "abcdefghijk");

  const invalidVideoArticles = articles.map((article) => ({ ...article }));
  invalidVideoArticles[80].videoId = "";
  invalidVideoArticles[80].thumbnailUrl = "";
  invalidVideoArticles[80].image = "";
  const invalidVideoFeed = buildHomeFeed(
    { articles: invalidVideoArticles },
    now,
    { maxArticles: 80, maxArticlesPerSource: 3 }
  );
  assert.equal(invalidVideoFeed.payload.articles.some((article) => article.contentType === "video"), false);
});

test("complete feeds are not capped and pagination retains every article", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const source = {
    name: "Publisher",
    url: "https://publisher.example/rss.xml",
    website: "https://publisher.example/",
    country: "ML",
    region: "Mali"
  };
  const collection = {
    articles: Array.from({ length: 600 }, (_, index) => ({
      id: `article-${index}`,
      title: `Article ${index}`,
      summary: "Résumé",
      sourceId: "publisher",
      sourceName: "Publisher",
      sourceUrl: "https://publisher.example/",
      originalUrl: `https://publisher.example/${index}`,
      publishedAt: new Date(now.getTime() - index * 60 * 1000).toISOString(),
      collectedAt: now.toISOString(),
      category: "Actualités",
      language: "fr"
    })),
    articlesAccepted: 600,
    articlesRejected: 0,
    duplicateArticles: 0,
    sourceResults: new Map()
  };
  const result = buildPublicFeed(collection, [source], now);
  assert.equal(result.feed.articleCount, 600);
  const pages = paginateArticles(result.feed.articles, result.feed.generatedAt, "test-generation");
  assert.ok(pages.length >= 1);
  assert.equal(pages.reduce((total, page) => total + page.articleCount, 0), 600);
  const index = buildFeedIndex(result.feed, { articles: result.feed.articles.slice(0, 80) }, pages, "test-generation");
  assert.equal(index.articleCount, 600);
  assert.equal(index.generationId, "test-generation");
});
