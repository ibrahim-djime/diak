import test from "node:test";
import assert from "node:assert/strict";
import {
  discoverCatalogFiles,
  normalizeVideoRecord
} from "../video-catalog.js";

test("normalise les plateformes officielles sans convertir les URL en MP4", () => {
  const base = "https://example.test/Z/";
  const youtube = normalizeVideoRecord({
    id: "yt-1",
    title: "Vidéo YouTube",
    platform: "youtube",
    url: "https://www.youtube.com/watch?v=abc123",
    status: "active"
  }, base);
  assert.equal(youtube.platform, "youtube");
  assert.equal(youtube.videoId, "abc123");
  assert.equal(youtube.media.original, "https://www.youtube.com/watch?v=abc123");

  const html5 = normalizeVideoRecord({
    id: "mp4-1",
    title: "Vidéo directe",
    platform: "html5",
    url: "/videos/sample.mp4",
    status: "active"
  }, base);
  assert.equal(html5.platform, "html5");
  assert.equal(html5.url, "https://example.test/videos/sample.mp4");
});

test("détecte les fichiers dans l'ordre des séries", async () => {
  const files = new Map([
    ["https://example.test/Z/video1_1.json", JSON.stringify([{ id: "a", title: "A", status: "active" }])],
    ["https://example.test/Z/video1_2.json", JSON.stringify([{ id: "b", title: "B", status: "active" }])],
    ["https://example.test/Z/video2_1.json", JSON.stringify([{ id: "c", title: "C", status: "active" }])]
  ]);
  const fetcher = async (url) => {
    if (!files.has(url)) return { ok: false, status: 404 };
    return { ok: true, status: 200, text: async () => files.get(url) };
  };

  const result = await discoverCatalogFiles("https://example.test/Z/", fetcher);
  assert.deepEqual(result.files.map((file) => file.name), [
    "video1_1.json",
    "video1_2.json",
    "video2_1.json"
  ]);
});

test("rejette les entrées sans identifiant", () => {
  assert.throws(
    () => normalizeVideoRecord({ title: "Sans identifiant" }, "https://example.test/Z/"),
    /identifiant/
  );
});
