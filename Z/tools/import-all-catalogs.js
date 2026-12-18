import { createHash } from "node:crypto";
import { mkdir, readFile, rename, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalVideoKey, detectVideoLink } from "../video-catalog.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDirectory, "..");
const videosDirectory = path.join(root, "videos");
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

function cleanUrl(value) {
  return String(value || "").replace(/[),.;!?}\]]+$/, "").trim();
}

function parseCsv(text) {
  const delimiter = (text.match(/;/g)?.length || 0) > (text.match(/,/g)?.length || 0) ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"' && quoted && text[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function csvObjects(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const headers = rows[0].map((header) => header.trim());
  return rows.slice(1).map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] || ""])));
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(fullPath));
    else files.push(fullPath);
  }
  return files;
}

function trailerType(title) {
  if (!title) return "";
  if (/\b(official\s+trailer|bande[- ]annonce|trailer|teaser|preview|promo)\b/i.test(title)) return "trailer";
  return "";
}

function categoryFor(relativePath, record) {
  const source = relativePath.replace(/\\/g, "/").toLowerCase();
  if (source.includes("sports") || source.includes("basketball") || source.includes("football")) return "sports";
  if (source.includes("gaming")) return "gaming";
  if (source.includes("music")) return "music";
  if (source.includes("curiosites")) return "curiosites-decouvertes";
  if (source.includes("lifestyle")) return "lifestyle-cuisine-voyages";
  if (source.includes("actualites")) return "actualites-interviews-temoignages";
  if (source.includes("astuces")) return "astuces-apprentissage";
  if (source.includes("exfuntube") || source.includes("fun")) return "fun";
  if (source.includes("personnal")) return "personnalites-celebrites";
  const category = String(record.category || "").toLowerCase();
  if (["football", "basketball", "sports", "sport", "athletics", "motor-sports", "water-sports"].includes(category)) return "sports";
  if (["gaming", "game", "esport", "e-sport"].includes(category)) return "gaming";
  if (["music", "dance", "musique"].includes(category)) return "music";
  if (["actualites", "news", "interviews", "interview"].includes(category)) return "actualites-interviews-temoignages";
  if (["lifestyle", "cuisine", "travel", "voyages", "curiosites-decouvertes"].includes(category)) return category;
  return "films";
}

function candidateRecord(record, relativePath) {
  const url = cleanUrl(record.url || record.youtube_link || record.youtubeUrl || record.videoUrl || record.embedUrl);
  if (!url) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return null;
  const detected = detectVideoLink(parsed.href);
  if (!detected.recognized) return null;
  const title = String(record.title || record.name || record.description || "").trim();
  const category = categoryFor(relativePath, record);
  const id = `video-${createHash("sha256").update(detected.canonicalKey).digest("hex").slice(0, 20)}`;
  const normalized = {
    id,
    url: parsed.href,
    platform: detected.platform,
    type: detected.type,
    playbackMode: detected.platform === "youtube" ? "official-embed" : (detected.type === "direct" ? "direct" : "external"),
    availability: "non vérifié",
    canonicalKey: detected.canonicalKey,
    category
  };
  if (title) normalized.title = title;
  if (record.description) normalized.description = String(record.description).trim();
  if (record.thumbnail) normalized.thumbnail = String(record.thumbnail);
  if (record.channel || record.source || record.creator) normalized.sourceChannel = String(record.channel || record.source || record.creator).trim();
  if (record.tags) normalized.tags = Array.isArray(record.tags) ? record.tags : String(record.tags).split(",").map((tag) => tag.trim()).filter(Boolean);
  const type = trailerType(title);
  if (type) normalized.trailerType = type;
  return normalized;
}

function collectFromValue(value, results) {
  if (typeof value === "string") {
    for (const match of value.matchAll(URL_PATTERN)) results.push(cleanUrl(match[0]));
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectFromValue(item, results));
  } else if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      if (/url|link|youtube/i.test(key) && typeof nested === "string") {
        for (const match of nested.matchAll(URL_PATTERN)) results.push(cleanUrl(match[0]));
      }
      collectFromValue(nested, results);
    }
  }
}

function collectVideoIds(value, results) {
  if (typeof value === "string") {
    const id = value.trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(id)) results.push(id);
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectVideoIds(item, results));
  } else if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      if (/^[A-Za-z0-9_-]{11}$/.test(key)) results.push(key);
      collectVideoIds(nested, results);
    }
  }
}

async function writeJsonAtomically(filePath, data) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await rename(temporaryPath, filePath);
}

async function readExistingCatalog() {
  const indexPath = path.join(root, "videos-index.json");
  const index = JSON.parse(await readFile(indexPath, "utf8"));
  const existing = [];
  for (const file of index.files) {
    const rows = JSON.parse(await readFile(path.join(root, file.path), "utf8"));
    existing.push(...rows);
  }
  return { index, existing };
}

async function main() {
  const allFiles = await listFiles(videosDirectory);
  const candidates = [];
  const stats = { files: 0, entries: 0, extracted: 0, unique: 0, rejected: 0, duplicates: 0 };

  for (const filePath of allFiles) {
    const relativePath = path.relative(root, filePath).replace(/\\/g, "/");
    const lower = filePath.toLowerCase();
    const extension = path.extname(filePath).toLowerCase();
    if (![".json", ".jsonl", ".csv", ".txt"].includes(extension)) continue;
    if (lower.includes("candidates-report") || lower.endsWith("-report.json") || lower.endsWith("sources-status.json")) continue;
    if (!(
      lower.includes("candidates") ||
      lower.endsWith("exfuntube.json") ||
      lower.endsWith("brace_videos_info.csv") ||
      lower.endsWith("symmv.csv") ||
      lower.includes("music") ||
      lower.includes("sports-candidates") ||
      lower.includes("gaming-esport-candidates") ||
      lower.includes("youtube-travel-videos-metadata.csv") ||
      lower.includes("youcook2-metadata.jsonl") ||
      lower.includes("fifa-world-cup-meta.jsonl") ||
      lower.includes("nba-games.jsonl") ||
      lower.includes("gameverse_dataset.csv") ||
      lower.includes("coin.json")
    )) continue;

    stats.files += 1;
    const content = await readFile(filePath, "utf8");
    if (extension === ".json") {
      let data;
      try { data = JSON.parse(content.replace(/^\uFEFF/, "")); } catch { continue; }
      stats.entries += 1;
      if (Array.isArray(data)) {
        stats.entries += data.length - 1;
        data.forEach((record) => {
          if (!record || typeof record !== "object") return;
          const recordUrl = record.url || record.youtube_link || record.embedUrl;
          if (recordUrl) candidates.push(candidateRecord({ ...record, url: recordUrl }, relativePath));
          else {
            const urls = [];
            collectFromValue(record, urls);
            urls.forEach((url) => candidates.push(candidateRecord({ url }, relativePath)));
          }
        });
      } else {
        const urls = [];
        collectFromValue(data, urls);
        const ids = [];
        collectVideoIds(data, ids);
        const uniqueUrls = [...new Set(urls)];
        stats.entries += uniqueUrls.length;
        uniqueUrls.forEach((url) => candidates.push(candidateRecord({ url }, relativePath)));
        [...new Set(ids)].forEach((id) => candidates.push(candidateRecord({
          url: `https://www.youtube.com/watch?v=${id}`
        }, relativePath)));
      }
    } else if (extension === ".jsonl") {
      for (const line of content.split(/\r?\n/)) {
        if (!line.trim()) continue;
        stats.entries += 1;
        try {
          const record = JSON.parse(line);
          const recordUrl = record.url || record.youtube_link || record.videoUrl;
          if (recordUrl) candidates.push(candidateRecord({ ...record, url: recordUrl }, relativePath));
        } catch {}
      }
    } else if (extension === ".csv") {
      for (const record of csvObjects(content)) {
        stats.entries += 1;
        const recordUrl = record.url || record.link || record.videoUrl || record.youtube_link || record.youtubeUrl;
        if (recordUrl) candidates.push(candidateRecord({ ...record, url: recordUrl }, relativePath));
        else {
          const urls = [];
          collectFromValue(record, urls);
          urls.forEach((url) => candidates.push(candidateRecord({ url }, relativePath)));
        }
      }
    } else {
      const urls = [...content.matchAll(URL_PATTERN)].map((match) => cleanUrl(match[0]));
      stats.entries += urls.length;
      urls.forEach((url) => candidates.push(candidateRecord({ url }, relativePath)));
    }
  }

  const { index, existing } = await readExistingCatalog();
  const knownKeys = new Set();
  const knownIds = new Set();
  for (const row of existing) {
    if (typeof row.url === "string") knownKeys.add(canonicalVideoKey(row.url));
    if (typeof row.id === "string") knownIds.add(row.id);
  }
  const additions = [];
  for (const candidate of candidates.filter(Boolean)) {
    stats.extracted += 1;
    if (!candidate.canonicalKey || knownKeys.has(candidate.canonicalKey) || knownIds.has(candidate.id)) {
      stats.duplicates += 1;
      continue;
    }
    knownKeys.add(candidate.canonicalKey);
    knownIds.add(candidate.id);
    additions.push(candidate);
  }
  stats.unique = knownKeys.size;
  stats.rejected = stats.extracted - additions.length - stats.duplicates;

  existing.push(...additions);
  const batches = [];
  for (let start = 0; start < existing.length; start += 500) {
    batches.push(existing.slice(start, start + 500));
  }
  const files = [];
  for (let index = 0; index < batches.length; index += 1) {
    const filePath = `videos/catalog-${String(index + 1).padStart(3, "0")}.json`;
    await writeJsonAtomically(path.join(root, filePath), batches[index]);
    files.push({ path: filePath, order: index + 1, count: batches[index].length });
  }

  const categoryCounts = {};
  for (const row of existing) categoryCounts[row.category || "uncategorized"] = (categoryCounts[row.category || "uncategorized"] || 0) + 1;
  const updatedIndex = {
    ...index,
    version: 3,
    total: existing.length,
    files,
    generation: "z-unified-catalog-20261217",
    generatedAt: "2026-12-17",
    categories: {
      humour: { label: "Humour, blagues et sketchs", count: categoryCounts.fun || 0 },
      music: { label: "Musique et danse", count: categoryCounts.music || 0 },
      sports: { label: "Football et sport", count: categoryCounts.sports || 0 },
      films: { label: "Films, séries et anime", count: categoryCounts.films || 0 },
      astuces: { label: "Astuces et apprentissage", count: categoryCounts["astuces-apprentissage"] || 0 },
      curiosites: { label: "Curiosités et découvertes", count: categoryCounts["curiosites-decouvertes"] || 0 },
      lifestyle: { label: "Lifestyle, cuisine et voyages", count: categoryCounts["lifestyle-cuisine-voyages"] || 0 },
      gaming: { label: "Gaming et e-sport", count: categoryCounts.gaming || 0 },
      actualites: { label: "Actualités, interviews et témoignages", count: categoryCounts["actualites-interviews-temoignages"] || 0 },
      personnalites: { label: "Personnalités et célébrités", count: categoryCounts["personnalites-celebrites"] || 0 }
    },
    importStats: { ...stats, added: additions.length, existing: existing.length - additions.length }
  };
  await writeJsonAtomically(path.join(root, "videos-index.json"), updatedIndex);
  await writeJsonAtomically(path.join(root, "tools", "catalog-import-report.json"), updatedIndex.importStats);
  console.log(JSON.stringify(updatedIndex.importStats, null, 2));
  console.log(`Catalogue central: ${existing.length} liens uniques.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
