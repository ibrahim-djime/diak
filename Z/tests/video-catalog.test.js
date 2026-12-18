import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  canonicalVideoKey,
  createVideoCatalog,
  detectVideoLink,
  getOfficialEmbedUrl,
  normalizeVideoRecord,
  VIDEO_BATCH_SIZE
} from "../video-catalog.js";
import { importVideoLinks, parseImportContent } from "../tools/import-videos.js";

test("normalise les URL, reconnaît les fichiers directs et accepte un titre inconnu", () => {
  const record = normalizeVideoRecord({
    id: "direct-1",
    url: "https://cdn.example.test/video.webm"
  }, "https://example.test/Z/");
  assert.equal(record.platform, "direct");
  assert.equal(record.type, "direct");
  assert.equal(record.playbackMode, "direct");
  assert.equal(record.availability, "non vérifié");
  assert.equal("title" in record, false);
  assert.throws(() => normalizeVideoRecord({
    id: "bad",
    url: "javascript:alert(1)"
  }, "https://example.test/Z/"), /HTTP/);
});

test("détecte les plateformes et déduplique les variantes YouTube", () => {
  const longUrl = "https://www.youtube.com/watch?v=abc123&utm_source=test";
  const shortUrl = "https://youtu.be/abc123";
  assert.equal(detectVideoLink(longUrl).platform, "youtube");
  assert.equal(canonicalVideoKey(longUrl), canonicalVideoKey(shortUrl));
  assert.equal(detectVideoLink("https://vimeo.com/76979871").platform, "vimeo");
  assert.equal(detectVideoLink("https://www.tiktok.com/@creator/video/12345").platform, "tiktok");
  assert.equal(detectVideoLink("https://example.test/video.mp4").platform, "direct");
});

test("conserve la catégorie films des bandes-annonces YouTube", () => {
  const record = normalizeVideoRecord({
    id: "yt-trailer",
    url: "https://www.youtube.com/watch?v=abc123",
    platform: "youtube",
    category: "films",
    trailerType: "trailer"
  }, "https://example.test/Z/");
  assert.equal(record.category, "films");
  assert.equal(record.trailerType, "trailer");
});

test("ne prépare que des lecteurs officiels et ne transforme pas les pages en fichiers", () => {
  const youtube = normalizeVideoRecord({
    id: "yt",
    url: "https://www.youtube.com/watch?v=abc123"
  }, "https://example.test/Z/");
  assert.equal(getOfficialEmbedUrl(youtube), "https://www.youtube.com/embed/abc123?playsinline=1&rel=0&enablejsapi=1");

  const vimeo = normalizeVideoRecord({
    id: "vm",
    url: "https://vimeo.com/76979871"
  }, "https://example.test/Z/");
  assert.equal(getOfficialEmbedUrl(vimeo), "https://player.vimeo.com/video/76979871?playsinline=1");

  const direct = normalizeVideoRecord({
    id: "mp4",
    url: "https://cdn.example.test/video.mp4"
  }, "https://example.test/Z/");
  assert.equal(getOfficialEmbedUrl(direct), null);

  const external = normalizeVideoRecord({
    id: "external",
    url: "https://example.test/watch/opaque"
  }, "https://example.test/Z/");
  assert.equal(external.playbackMode, "external");
});

test("charge 12 éléments par lot, reporte le fichier suivant et réutilise le cache", async () => {
  const firstRows = Array.from({ length: 12 }, (_, index) => ({
    id: `video-${index}`,
    url: `https://www.youtube.com/watch?v=video${index}`
  }));
  const secondRows = [{ id: "video-12", url: "https://vimeo.com/76979871" }];
  const payloads = new Map([
    ["https://example.test/Z/videos-index.json", {
      total: 13,
      files: [
        { path: "videos/videos-001.json", order: 1, count: 12 },
        { path: "videos/videos-002.json", order: 2, count: 1 }
      ]
    }],
    ["https://example.test/Z/videos/videos-001.json", firstRows],
    ["https://example.test/Z/videos/videos-002.json", secondRows]
  ]);
  const calls = new Map();
  const fetcher = async (url) => {
    calls.set(url, (calls.get(url) || 0) + 1);
    if (!payloads.has(url)) return { ok: false, status: 404 };
    return { ok: true, json: async () => payloads.get(url) };
  };
  const catalog = await createVideoCatalog({ baseUrl: "https://example.test/Z/", fetcher });

  assert.equal(VIDEO_BATCH_SIZE, 12);
  assert.equal(calls.get("https://example.test/Z/videos-index.json"), 1);
  const first = await catalog.loadNextBatch();
  assert.equal(first.videos.length, 12);
  assert.equal(first.hasMore, true);
  assert.equal(calls.get("https://example.test/Z/videos/videos-001.json"), 1);
  assert.equal(calls.has("https://example.test/Z/videos/videos-002.json"), false);

  const last = await catalog.loadNextBatch();
  assert.equal(last.videos.length, 1);
  assert.equal(last.hasMore, false);
  assert.equal(calls.get("https://example.test/Z/videos/videos-002.json"), 1);
  const all = await catalog.loadAllVideos();
  assert.equal(all.videos.length, 13);
  assert.equal(calls.get("https://example.test/Z/videos/videos-001.json"), 1);
  assert.equal(calls.get("https://example.test/Z/videos/videos-002.json"), 1);
});

test("réessaie le chargement d'un fichier après une erreur réseau", async () => {
  let fileRequests = 0;
  const fetcher = async (url) => {
    if (url.endsWith("videos-index.json")) {
      return {
        ok: true,
        json: async () => ({ total: 1, files: [{ path: "videos/one.json", order: 1, count: 1 }] })
      };
    }
    fileRequests += 1;
    if (fileRequests === 1) return { ok: false, status: 503 };
    return {
      ok: true,
      json: async () => [{ id: "retry", url: "https://vimeo.com/76979871" }]
    };
  };
  const catalog = await createVideoCatalog({ baseUrl: "https://example.test/Z/", fetcher });
  await assert.rejects(catalog.loadNextBatch(), /503/);
  const result = await catalog.loadNextBatch();
  assert.equal(result.videos.length, 1);
  assert.equal(fileRequests, 2);
});

test("charge toutes les données en séquence pour éviter une rafale réseau", async () => {
  const files = Array.from({ length: 3 }, (_, index) => ({
    path: `videos/sequential-${index + 1}.json`,
    order: index + 1,
    count: 1
  }));
  const payloads = new Map([
    ["https://example.test/Z/videos-index.json", { total: 3, files }],
    ...files.map((file, index) => [
      `https://example.test/Z/${file.path}`,
      [{ id: `sequential-${index}`, url: `https://youtu.be/sequential${index}` }]
    ])
  ]);
  let activeRequests = 0;
  let maximumActiveRequests = 0;
  const fetcher = async (url) => {
    activeRequests += 1;
    maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
    await new Promise((resolve) => setTimeout(resolve, 5));
    activeRequests -= 1;
    return { ok: true, json: async () => payloads.get(url) };
  };
  const catalog = await createVideoCatalog({ baseUrl: "https://example.test/Z/", fetcher });
  const result = await catalog.loadAllVideos();
  assert.equal(result.videos.length, 3);
  assert.equal(maximumActiveRequests, 1);
});

test("l'index réel correspond aux fichiers et toutes les URL sont uniques", async () => {
  const root = new URL("../", import.meta.url);
  const index = JSON.parse(await readFile(new URL("videos-index.json", root), "utf8"));
  const entries = [];
  for (const [position, file] of index.files.entries()) {
    assert.equal(file.order, position + 1);
    assert.ok(file.count <= 500);
    const rows = JSON.parse(await readFile(new URL(file.path, root), "utf8"));
    assert.equal(rows.length, file.count);
    entries.push(...rows);
  }
  assert.equal(entries.length, index.total);
  assert.equal(new Set(entries.map((item) => item.id)).size, entries.length);
  assert.equal(new Set(entries.map((item) => canonicalVideoKey(item.url))).size, entries.length);
  assert.equal(index.total, entries.length);
  assert.ok(index.total >= 1001);
  assert.ok(index.categories && Object.keys(index.categories).length >= 10);
});

test("charge un catalogue de test de plus de 3 000 vidéos sans requêtes répétées", async () => {
  const total = 3001;
  const files = Array.from({ length: Math.ceil(total / 500) }, (_, fileIndex) => {
    const start = fileIndex * 500;
    const count = Math.min(500, total - start);
    return {
      path: `videos/perf-${fileIndex + 1}.json`,
      order: fileIndex + 1,
      count,
      rows: Array.from({ length: count }, (_, offset) => {
        const index = start + offset;
        return { id: `perf-${index}`, url: `https://youtube.com/watch?v=perf${index}` };
      })
    };
  });
  const payloads = new Map([
    ["https://example.test/Z/videos-index.json", {
      total,
      files: files.map(({ path: filePath, order, count }) => ({ path: filePath, order, count }))
    }],
    ...files.map((file) => [`https://example.test/Z/${file.path}`, file.rows])
  ]);
  const calls = new Map();
  const fetcher = async (url) => {
    calls.set(url, (calls.get(url) || 0) + 1);
    return { ok: true, json: async () => payloads.get(url) };
  };
  const catalog = await createVideoCatalog({ baseUrl: "https://example.test/Z/", fetcher });
  const firstBatch = await catalog.loadNextBatch();
  assert.equal(firstBatch.videos.length, 12);
  assert.equal(calls.get("https://example.test/Z/videos/perf-1.json"), 1);
  assert.equal(calls.has("https://example.test/Z/videos/perf-2.json"), false);
  const all = await catalog.loadAllVideos();
  assert.equal(all.videos.length, total);
  assert.equal(new Set(all.videos.map((video) => video.canonicalKey)).size, total);
  assert.equal(calls.size, files.length + 1);
  assert.ok([...calls.values()].every((count) => count === 1));
});

test("lit les formats CSV, TXT et JSON et importe sans écraser les liens", async () => {
  const csv = parseImportContent('url,title\r\n"https://youtu.be/abc123","Titre, avec virgule"\r\n', ".csv");
  assert.deepEqual(csv, [{ url: "https://youtu.be/abc123", title: "Titre, avec virgule" }]);
  assert.deepEqual(parseImportContent("url;titre\nhttps://vimeo.com/123;Exemple\n", ".csv"), [
    { url: "https://vimeo.com/123", title: "Exemple" }
  ]);
  assert.deepEqual(parseImportContent("https://vimeo.com/123\n", ".txt"), [{ url: "https://vimeo.com/123" }]);
  assert.deepEqual(parseImportContent('{"links":[{"url":"https://vimeo.com/123","title":"Exemple"}]}', ".json"), [
    { url: "https://vimeo.com/123", title: "Exemple" }
  ]);
  assert.throws(() => parseImportContent("{", ".json"), /JSON/);

  const root = await mkdtemp(path.join(os.tmpdir(), "z-video-import-"));
  try {
    await mkdir(path.join(root, "videos"), { recursive: true });
    const initialRows = Array.from({ length: 499 }, (_, index) => ({
      id: `seed-${index}`,
      url: `https://youtube.com/watch?v=seed${index}`,
      platform: "youtube",
      type: "page",
      availability: "non vérifié"
    }));
    await writeFile(path.join(root, "videos", "videos-001.json"), JSON.stringify(initialRows));
    await writeFile(path.join(root, "videos-index.json"), JSON.stringify({
      version: 1,
      total: 499,
      files: [{ path: "videos/videos-001.json", order: 1, count: 499 }]
    }));
    const inputPath = path.join(root, "incoming.csv");
    await writeFile(inputPath, [
      "url,title",
      "https://youtu.be/seed0,Alias en double",
      "https://cdn.example.test/new.mp4,Nouvelle vidéo directe",
      "https://example.net/watch/abc,Plateforme non reconnue",
      "ftp://example.net/file.mp4,URL invalide",
      "not-a-url,Adresse invalide"
    ].join("\n"));

    const result = await importVideoLinks(inputPath, { projectDirectory: root });
    assert.equal(result.added, 2);
    assert.equal(result.duplicates, 1);
    assert.equal(result.unrecognized.length, 1);
    assert.equal(result.invalid.length, 2);
    assert.equal(result.total, 501);

    const updatedIndex = JSON.parse(await readFile(path.join(root, "videos-index.json"), "utf8"));
    assert.deepEqual(updatedIndex.files.map((file) => file.count), [500, 1]);
    assert.ok(updatedIndex.files.every((file) => file.count <= 500));
    const added = JSON.parse(await readFile(path.join(root, "videos", "videos-002.json"), "utf8"));
    assert.equal(added.length, 1);
    assert.equal(added[0].availability, "non vérifié");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
