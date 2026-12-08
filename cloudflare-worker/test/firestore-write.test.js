import assert from "node:assert/strict";
import test from "node:test";
import { parseRssFeed } from "../src/feed-parser.js";
import {
  assertBatchWriteSuccess,
  createFirestoreDocumentWrite,
  parseBatchGetResponse
} from "../src/firestore-write.js";
import { normalizeArticleForStorage } from "../src/index.js";

test("RSS parsing preserves article fields without inventing a country", async () => {
  const publishedAt = new Date(Date.now() - 60 * 1000);
  const expectedPublishedAt = new Date(Math.floor(publishedAt.getTime() / 1000) * 1000);
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title>Actualité locale</title>
    <link>https://news.example/story?id=1</link>
    <description>Résumé de l'article</description>
    <pubDate>${publishedAt.toUTCString()}</pubDate>
    <enclosure url="https://news.example/image.jpg" type="image/jpeg" />
  </item></channel></rss>`;
  const articles = await parseRssFeed(xml, {
    name: "Flux de test",
    url: "https://news.example/feed.xml",
    category: "Actualités",
    language: "fr"
  });

  assert.equal(articles.length, 1);
  assert.equal(articles[0].title, "Actualité locale");
  assert.equal(articles[0].description, "Résumé de l'article");
  assert.equal(articles[0].image, "https://news.example/image.jpg");
  assert.equal(articles[0].publishedAt, expectedPublishedAt.toISOString());
  assert.equal("countryCode" in articles[0], false);
});

test("RSS parsing does not mistake the publisher location for the article location", async () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title>Actualité régionale</title>
    <link>https://news.example/regional-story</link>
    <pubDate>${new Date(Date.now() - 60 * 1000).toUTCString()}</pubDate>
  </item></channel></rss>`;
  const articles = await parseRssFeed(xml, {
    name: "Flux régional",
    url: "https://news.example/feed.xml",
    category: "Actualités",
    language: "fr",
    region: "Afrique de l'Ouest",
    country: "MLI"
  });

  assert.equal(articles.length, 1);
  assert.equal("region" in articles[0], false);
  assert.equal("country" in articles[0], false);
  assert.equal(articles[0].publisherRegion, "Afrique de l'Ouest");
  assert.equal(articles[0].publisherCountry, "MLI");
});

test("RSS parsing rejects articles without a publication date", async () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title>Article sans date</title>
    <link>https://news.example/undated-story</link>
  </item></channel></rss>`;
  const articles = await parseRssFeed(xml, {
    name: "Flux de test",
    url: "https://news.example/feed.xml",
    category: "Actualités",
    language: "fr"
  });

  assert.equal(articles.length, 0);
});

test("RSS parsing rejects future publication dates", async () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title>Article futur</title>
    <link>https://news.example/future-story</link>
    <pubDate>${new Date(Date.now() + 60 * 1000).toUTCString()}</pubDate>
  </item></channel></rss>`;
  const articles = await parseRssFeed(xml, {
    name: "Flux de test",
    url: "https://news.example/feed.xml",
    category: "Actualités",
    language: "fr"
  });

  assert.equal(articles.length, 0);
});

test("Firestore article normalization keeps a missing publication date empty", () => {
  const now = new Date("2026-11-11T10:00:00.000Z");
  const article = normalizeArticleForStorage({ publishedAt: null }, now);

  assert.equal(article.publishedAt, null);
  assert.equal(article.collectedAt, now.toISOString());
  assert.equal(article.updatedAt, now.toISOString());
});

test("Firestore article normalization preserves a real publication date", () => {
  const publishedAt = "2026-11-10T09:30:00.000Z";
  const article = normalizeArticleForStorage({ publishedAt });

  assert.equal(article.publishedAt, publishedAt);
});

test("batchGet accepts streamed found/missing JSON responses", () => {
  const response = [
    { found: { name: "projects/demo/databases/(default)/documents/info_articles/a" } },
    { missing: "projects/demo/databases/(default)/documents/info_articles/b" }
  ].map(JSON.stringify).join("\n");

  assert.deepEqual(parseBatchGetResponse(response), [
    { found: { name: "projects/demo/databases/(default)/documents/info_articles/a" } },
    { missing: "projects/demo/databases/(default)/documents/info_articles/b" }
  ]);
});

test("batchWrite uses the REST Write shape and masks only intended fields", () => {
  const write = createFirestoreDocumentWrite("projects/demo/databases/(default)/documents/info_articles/a", {
    title: { stringValue: "Article" },
    publishedAt: { timestampValue: "2026-01-01T00:00:00Z" }
  }, true);

  assert.deepEqual(write.updateMask.fieldPaths, ["title", "publishedAt"]);
  assert.equal(write.update.name, "projects/demo/databases/(default)/documents/info_articles/a");
  assert.deepEqual(write.currentDocument, { exists: true });
  assert.equal("operation" in write, false);
  assert.equal("documentFields" in write, false);
});

test("batchWrite rejects per-document errors and missing statuses", () => {
  assert.doesNotThrow(() => assertBatchWriteSuccess({ status: [{}, { code: 0 }] }, 2));
  assert.throws(
    () => assertBatchWriteSuccess({ status: [{}, { code: 7, message: "permission denied" }] }, 2),
    /permission denied/
  );
  assert.throws(() => assertBatchWriteSuccess({}, 1), /0 statuses for 1 writes/);
});