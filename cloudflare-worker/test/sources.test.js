import assert from "node:assert/strict";
import test from "node:test";
import SOURCES from "../src/sources.js";
import { discoverFeedUrls } from "../src/feed-parser.js";

test("Cloudflare collector includes all 300 catalog websites", () => {
  assert.equal(SOURCES.length, 300);
  assert.ok(SOURCES.every((source) => source.url && source.website));
  assert.equal(new Set(SOURCES.map((source) => source.url)).size, 300);
});

test("feed autodiscovery resolves relative RSS links without accepting external hosts", () => {
  const html = [
    '<link rel="alternate" type="application/rss+xml" href="/rss.xml">',
    '<link rel="alternate" type="application/atom+xml" href="https://elsewhere.example/feed">'
  ].join("");

  assert.deepEqual(
    discoverFeedUrls(html, "https://publisher.example/"),
    ["https://publisher.example/rss.xml"]
  );
});
