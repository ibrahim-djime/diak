import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalVideoKey, detectVideoLink, normalizeVideoRecord } from "../video-catalog.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");
const URL_PATTERN = /(?:https?|ftp):\/\/[^\s<>"'`]+/gi;

function cleanCandidate(value) {
  return value.replace(/[),.;!?}\]]+$/g, "");
}

function findUrls(value) {
  return [...String(value).matchAll(URL_PATTERN)].map((match) => cleanCandidate(match[0]));
}

function findCandidates(value) {
  const found = findUrls(value);
  if (found.length) return found;
  const candidate = String(value).trim();
  return /^(?:https?|ftp):\/\//i.test(candidate) || /^www\./i.test(candidate) ? [candidate] : [];
}

function csvDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  for (let index = 0; index < firstLine.length; index += 1) {
    if (firstLine[index] === '"' && firstLine[index + 1] === '"' && quoted) {
      index += 1;
    } else if (firstLine[index] === '"') {
      quoted = !quoted;
    } else if (!quoted && firstLine[index] === ",") {
      commas += 1;
    } else if (!quoted && firstLine[index] === ";") {
      semicolons += 1;
    }
  }
  return semicolons > commas ? ";" : ",";
}

function parseCsvRows(text) {
  const delimiter = csvDelimiter(text);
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
  if (quoted) throw new Error("CSV invalide : guillemet non fermé.");
  return rows;
}

function collectJsonLinks(value, results) {
  if (typeof value === "string") {
    for (const url of findCandidates(value)) results.push({ url });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectJsonLinks(item, results));
    return;
  }
  if (!value || typeof value !== "object") return;

  const urlValue = value.url || value.link || value.src || value.videoUrl;
  if (typeof urlValue === "string") {
    for (const url of findCandidates(urlValue)) {
      const titleValue = value.title || value.name;
      results.push({ url, ...(typeof titleValue === "string" && titleValue.trim() ? { title: titleValue.trim() } : {}) });
    }
  }
  for (const [key, nestedValue] of Object.entries(value)) {
    if (["url", "link", "src", "videoUrl"].includes(key)) continue;
    collectJsonLinks(nestedValue, results);
  }
}

export function parseImportContent(content, extension) {
  content = content.replace(/^\uFEFF/, "");
  const normalizedExtension = extension.toLowerCase();
  if (normalizedExtension === ".json") {
    let data;
    try {
      data = JSON.parse(content);
    } catch {
      throw new Error("Le fichier JSON d'import est invalide.");
    }
    const results = [];
    collectJsonLinks(data, results);
    return results;
  }
  if (normalizedExtension === ".csv") {
    const rows = parseCsvRows(content);
    if (!rows.length) return [];
    const headers = rows[0].map((cell) => cell.trim().toLowerCase());
    const urlColumn = headers.findIndex((header) => ["url", "link", "src", "video", "videourl"].includes(header));
    if (urlColumn >= 0) {
      const titleColumn = headers.findIndex((header) => ["title", "name", "titre"].includes(header));
      return rows.slice(1).flatMap((cells) => {
        const rawValue = (cells[urlColumn] || "").trim();
        const candidates = findCandidates(rawValue);
        if (!candidates.length && rawValue) candidates.push(rawValue);
        return candidates.map((url) => ({
          url,
          ...(titleColumn >= 0 && cells[titleColumn]?.trim() ? { title: cells[titleColumn].trim() } : {})
        }));
      });
    }
    return rows.flatMap((cells) => cells.flatMap((cell) => findUrls(cell).map((url) => ({ url }))));
  }
  if (normalizedExtension === ".txt") return findUrls(content).map((url) => ({ url }));
  throw new Error("Format non pris en charge. Utilisez un fichier CSV, TXT ou JSON.");
}

function makeVideoRecord(candidate) {
  let url;
  try {
    url = new URL(candidate.url);
  } catch {
    return { error: `URL invalide ignorée : ${candidate.url}` };
  }
  if (!["http:", "https:"].includes(url.protocol)) return { error: `URL non HTTP(S) ignorée : ${candidate.url}` };
  const detected = detectVideoLink(url.href);
  const key = canonicalVideoKey(url.href);
  if (!key) return { error: `URL non reconnue comme lien vidéo : ${candidate.url}` };
  const id = `video-${createHash("sha256").update(key).digest("hex").slice(0, 20)}`;
  const record = {
    id,
    url: url.href,
    platform: detected.platform,
    type: detected.type,
    availability: "non vérifié"
  };
  if (candidate.title) record.title = candidate.title;
  return { record, key, recognized: detected.recognized };
}

async function writeJsonAtomically(filePath, data) {
  const temporaryPath = `${filePath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await rename(temporaryPath, filePath);
}

export async function importVideoLinks(inputPath, options = {}) {
  const root = options.projectDirectory || projectDirectory;
  const input = await readFile(inputPath, "utf8");
  const candidates = parseImportContent(input, path.extname(inputPath));
  const indexPath = path.join(root, "videos-index.json");
  const index = JSON.parse(await readFile(indexPath, "utf8"));
  const files = [...index.files].sort((a, b) => a.order - b.order);
  const existingRows = await Promise.all(files.map(async (file) => {
    const filePath = path.resolve(root, file.path);
    const rows = JSON.parse(await readFile(filePath, "utf8"));
    if (!Array.isArray(rows) || rows.length !== file.count || rows.length > 500) {
      throw new Error(`Le fichier ${file.path} ne correspond pas à videos-index.json.`);
    }
    return rows;
  }));
  const knownKeys = new Set();
  const knownIds = new Set();
  existingRows.flat().forEach((row) => {
    if (typeof row.url === "string") knownKeys.add(canonicalVideoKey(row.url));
    if (typeof row.id === "string") knownIds.add(row.id);
  });

  const invalid = [];
  const unrecognized = [];
  const additions = [];
  let duplicates = 0;
  for (const candidate of candidates) {
    const result = makeVideoRecord(candidate);
    if (result.error) {
      invalid.push(result.error);
      continue;
    }
    if (knownKeys.has(result.key) || knownIds.has(result.record.id)) {
      duplicates += 1;
      continue;
    }
    knownKeys.add(result.key);
    knownIds.add(result.record.id);
    additions.push(result.record);
    if (!result.recognized) unrecognized.push(result.record.url);
  }

  if (additions.length) {
    let tail = existingRows.at(-1) || [];
    let tailFile = files.at(-1);
    let offset = 0;
    while (offset < additions.length) {
      if (!tailFile || tail.length >= 500) {
        const order = files.length + 1;
        const name = `videos/videos-${String(order).padStart(3, "0")}.json`;
        tailFile = { path: name, order, count: 0 };
        tail = [];
        files.push(tailFile);
        existingRows.push(tail);
      }
      const available = 500 - tail.length;
      const chunk = additions.slice(offset, offset + available);
      tail.push(...chunk);
      tailFile.count = tail.length;
      offset += chunk.length;
      await writeJsonAtomically(path.resolve(root, tailFile.path), tail);
    }
  }

  const updatedIndex = {
    ...index,
    total: files.reduce((total, file) => total + file.count, 0),
    files
  };
  await writeJsonAtomically(indexPath, updatedIndex);
  return { added: additions.length, duplicates, invalid, unrecognized, total: updatedIndex.total };
}

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) throw new Error("Usage : node tools/import-videos.js <fichier.csv|txt|json>");
  const result = await importVideoLinks(path.resolve(process.cwd(), inputPath));
  console.log(`${result.added} lien(s) ajouté(s), ${result.duplicates} doublon(s), total : ${result.total}.`);
  for (const message of result.invalid) console.warn(message);
  for (const url of result.unrecognized) console.warn(`Plateforme non reconnue (conservée comme « autres ») : ${url}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
