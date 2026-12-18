export const VIDEO_BATCH_SIZE = 12;

const PLATFORM_LABELS = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  dailymotion: "Dailymotion",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
  reddit: "Reddit",
  pinterest: "Pinterest",
  direct: "Fichier vidéo direct",
  other: "Autre plateforme"
};

function isVideoFilePath(pathname) {
  return /\.(mp4|webm|mov|ogv|ogg|m3u8)$/i.test(pathname);
}

function youtubeVideoId(url) {
  if (url.hostname === "youtu.be") return url.pathname.split("/").filter(Boolean)[0] || "";
  const parts = url.pathname.split("/").filter(Boolean);
  return url.searchParams.get("v") ||
    (["embed", "shorts", "live", "v"].includes(parts[0]) ? parts[1] : "");
}

function canonicalPageUrl(url) {
  const copy = new URL(url.href);
  copy.hostname = copy.hostname.toLowerCase().replace(/^www\./, "");
  copy.hash = "";
  for (const key of [...copy.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|ref|source)$/i.test(key)) copy.searchParams.delete(key);
  }
  if (copy.pathname.length > 1) copy.pathname = copy.pathname.replace(/\/+$/, "");
  copy.searchParams.sort();
  return copy.href;
}

export function detectVideoLink(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return { platform: "other", type: "unknown", canonicalKey: "", recognized: false };
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    return { platform: "other", type: "unknown", canonicalKey: "", recognized: false };
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  let platform = "other";
  if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be" || host.endsWith(".youtube.com")) {
    platform = "youtube";
  } else if (host === "vimeo.com" || host.endsWith(".vimeo.com")) {
    platform = "vimeo";
  } else if (host === "dailymotion.com" || host === "dai.ly" || host.endsWith(".dailymotion.com")) {
    platform = "dailymotion";
  } else if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    platform = "tiktok";
  } else if (host === "instagram.com" || host.endsWith(".instagram.com")) {
    platform = "instagram";
  } else if (host === "facebook.com" || host === "fb.watch" || host.endsWith(".facebook.com")) {
    platform = "facebook";
  } else if (host === "x.com" || host === "twitter.com" || host.endsWith(".x.com")) {
    platform = "x";
  } else if (host === "reddit.com" || host.endsWith(".reddit.com")) {
    platform = "reddit";
  } else if (host === "pinterest.com" || host === "pin.it" || host.endsWith(".pinterest.com")) {
    platform = "pinterest";
  }

  const type = isVideoFilePath(url.pathname)
    ? "direct"
    : /\/(embed|player)\//i.test(url.pathname)
      ? "embed"
      : "page";

  let canonicalKey;
  if (platform === "youtube") {
    const id = youtubeVideoId(url);
    canonicalKey = id ? `youtube:${id}` : canonicalPageUrl(url);
  } else if (platform === "vimeo") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts.includes("video") ? parts[parts.indexOf("video") + 1] : parts[parts.length - 1];
    canonicalKey = id && /^\d+$/.test(id) ? `vimeo:${id}` : canonicalPageUrl(url);
  } else if (platform === "dailymotion") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts[0] === "video" ? parts[1]?.split("_")[0] :
      parts[0] === "embed" && parts[1] === "video" ? parts[2] : parts[0];
    canonicalKey = id ? `dailymotion:${id}` : canonicalPageUrl(url);
  } else if (platform === "tiktok") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts[parts.indexOf("video") + 1];
    canonicalKey = id && id !== "undefined" ? `tiktok:${id}` : canonicalPageUrl(url);
  } else if (platform === "instagram") {
    const parts = url.pathname.split("/").filter(Boolean);
    const code = ["p", "reel", "reels", "tv"].includes(parts[0]) ? parts[1] : "";
    canonicalKey = code ? `instagram:${code}` : canonicalPageUrl(url);
  } else if (platform === "x") {
    const parts = url.pathname.split("/").filter(Boolean);
    const statusIndex = parts.indexOf("status");
    canonicalKey = statusIndex >= 0 && parts[statusIndex + 1]
      ? `x:${parts[statusIndex + 1]}`
      : canonicalPageUrl(url);
  } else {
    canonicalKey = canonicalPageUrl(url);
  }

  return {
    platform: type === "direct" ? "direct" : platform,
    type,
    canonicalKey,
    recognized: platform !== "other" || type === "direct"
  };
}

export function canonicalVideoKey(value) {
  return detectVideoLink(value).canonicalKey;
}

export function getOfficialEmbedUrl(record, options = {}) {
  const auto = options.autoplay === true;
  let url;
  try {
    url = new URL(record.url);
  } catch {
    return null;
  }
  const platform = record.platform || detectVideoLink(url.href).platform;
  if (platform === "youtube") {
    const id = youtubeVideoId(url);
    if (!id) return null;
    // enablejsapi=1 requis pour pause/son via postMessage
    return `https://www.youtube.com/embed/${encodeURIComponent(id)}?playsinline=1&rel=0&enablejsapi=1${auto ? "&autoplay=1&mute=1" : ""}`;
  }
  if (platform === "vimeo") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts.includes("video") ? parts[parts.indexOf("video") + 1] : parts[parts.length - 1];
    if (!(id && /^\d+$/.test(id))) return null;
    return `https://player.vimeo.com/video/${encodeURIComponent(id)}?playsinline=1${auto ? "&autoplay=1&muted=1" : ""}`;
  }
  if (platform === "dailymotion") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts[0] === "video" ? parts[1]?.split("_")[0] :
      parts[0] === "embed" && parts[1] === "video" ? parts[2] : parts[0];
    if (!id) return null;
    return `https://www.dailymotion.com/embed/video/${encodeURIComponent(id)}${auto ? "?autoplay=1&mute=1" : ""}`;
  }
  if (platform === "facebook") {
    // Plugin vidéo existant ; autoplay/muted seulement si demandé
    const embed = new URL("https://www.facebook.com/plugins/video.php");
    embed.searchParams.set("href", url.href);
    embed.searchParams.set("show_text", "false");
    if (auto) { embed.searchParams.set("autoplay", "true"); embed.searchParams.set("muted", "true"); }
    return embed.href;
  }
  if (platform === "tiktok") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts[parts.indexOf("video") + 1];
    return id && id !== "undefined" ? `https://www.tiktok.com/embed/v2/${encodeURIComponent(id)}` : null; // pas d'autoplay forcé
  }
  if (platform === "instagram") {
    const parts = url.pathname.split("/").filter(Boolean);
    const code = ["p", "reel", "reels", "tv"].includes(parts[0]) ? parts[1] : "";
    const pathType = parts[0] === "reels" ? "reel" : parts[0];
    return code ? `https://www.instagram.com/${pathType}/${encodeURIComponent(code)}/embed` : null; // pas d'autoplay forcé
  }
  return null;
}

export function normalizeVideoRecord(record, baseUrl) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("Chaque entrée vidéo doit être un objet.");
  }
  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!id) throw new TypeError("Chaque vidéo doit avoir un identifiant.");

  const candidate = typeof record.url === "string" ? record.url.trim() : "";
  let url;
  try {
    url = new URL(candidate, baseUrl);
  } catch {
    throw new TypeError("URL vidéo invalide.");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new TypeError("Seules les URL HTTP(S) sont acceptées.");

  const link = detectVideoLink(url.href);
  const title = typeof record.title === "string" && record.title.trim() ? record.title.trim() : "";
  const availability = ["disponible", "inaccessible", "non vérifié"].includes(record.availability)
    ? record.availability
    : "non vérifié";
  const playbackMode = link.type === "direct"
    ? "direct"
    : getOfficialEmbedUrl({ url: url.href, platform: link.platform })
      ? "official-embed"
      : "external";
  const normalized = {
    id,
    url: url.href,
    platform: link.platform,
    type: link.type,
    playbackMode,
    availability,
    canonicalKey: link.canonicalKey,
    platformLabel: PLATFORM_LABELS[link.platform] || PLATFORM_LABELS.other
  };
  if (title) normalized.title = title;
  if (typeof record.thumbnail === "string") {
    try {
      const thumbnail = new URL(record.thumbnail, baseUrl);
      if (["http:", "https:"].includes(thumbnail.protocol)) normalized.thumbnail = thumbnail.href;
    } catch {
      throw new TypeError(`Miniature invalide pour ${id}.`);
    }
  }
  if (typeof record.description === "string" && record.description.trim()) normalized.description = record.description.trim();
  if (typeof record.category === "string" && record.category.trim()) {
    normalized.category = record.category.trim();
  } else if (record.trailerType || record.platform === "youtube") {
    normalized.category = "films";
  }
  if (typeof record.trailerType === "string" && record.trailerType.trim()) {
    normalized.trailerType = record.trailerType.trim();
  }
  if (Array.isArray(record.tags)) {
    normalized.tags = record.tags.filter((tag) => typeof tag === "string").map((tag) => tag.trim()).filter(Boolean);
  }
  return normalized;
}

async function fetchJson(url, fetcher) {
  const response = await fetcher(url);
  if (!response?.ok) throw new Error(`Chargement impossible (${response?.status || "réseau"}): ${url}`);
  try {
    return await response.json();
  } catch {
    throw new Error(`JSON invalide : ${url}`);
  }
}

function validateIndex(index, indexUrl) {
  if (!index || !Array.isArray(index.files)) throw new Error("videos-index.json ne contient pas de liste de fichiers.");
  const baseDirectory = new URL("./", indexUrl);
  const seenPaths = new Set();
  const files = index.files.map((file, indexInList) => {
    if (!file || typeof file.path !== "string" || !Number.isInteger(file.count) || file.count < 0 || file.count > 500) {
      throw new Error(`Entrée invalide dans videos-index.json (position ${indexInList + 1}).`);
    }
    const url = new URL(file.path, baseDirectory);
    if (url.origin !== baseDirectory.origin || !url.pathname.startsWith(baseDirectory.pathname) || seenPaths.has(url.href)) {
      throw new Error(`Chemin de données invalide ou dupliqué : ${file.path}`);
    }
    seenPaths.add(url.href);
    return {
      path: file.path,
      count: file.count,
      order: Number.isInteger(file.order) ? file.order : indexInList + 1,
      url: url.href
    };
  }).sort((a, b) => a.order - b.order);
  if (files.some((file, indexInList) => file.order !== indexInList + 1)) {
    throw new Error("L'ordre des fichiers de videos-index.json doit être continu à partir de 1.");
  }
  const total = files.reduce((sum, file) => sum + file.count, 0);
  if (Number.isInteger(index.total) && index.total !== total) {
    throw new Error(`Le total de videos-index.json (${index.total}) ne correspond pas au nombre de liens (${total}).`);
  }
  return { ...index, files, total };
}

export async function createVideoCatalog({ baseUrl, indexUrl, fetcher = globalThis.fetch } = {}) {
  const fallbackBase = new URL("./", import.meta.url).href;
  const directoryUrl = new URL("./", baseUrl || fallbackBase);
  const resolvedIndexUrl = new URL(indexUrl || "videos-index.json", directoryUrl).href;
  const index = validateIndex(await fetchJson(resolvedIndexUrl, fetcher), resolvedIndexUrl);
  const cache = new Map();
  const errors = [];
  const errorSet = new Set();
  let fileCursor = 0;
  let entryCursor = 0;
  const seenIds = new Set();
  const seenUrls = new Set();

  function addError(message) {
    if (!errorSet.has(message)) {
      errorSet.add(message);
      errors.push(message);
    }
  }

  function loadFile(file) {
    if (!cache.has(file.url)) {
      const request = fetchJson(file.url, fetcher)
        .then((data) => {
          if (data == null || (Array.isArray(data) && data.length === 0)) return []; // fichier vide: ignoré proprement
          if (!Array.isArray(data)) throw new Error(`${file.path} doit contenir un tableau JSON.`);
          if (data.length !== file.count) {
            addError(`${file.path} annonce ${file.count} liens, mais en contient ${data.length}.`);
          }
          const rows = [];
          for (let rowIndex = 0; rowIndex < data.length; rowIndex += 1) {
            try { rows.push(normalizeVideoRecord(data[rowIndex], directoryUrl.href)); }
            catch (error) { addError(`${file.path}, entrée ${rowIndex + 1}: ${error.message}`); }
          }
          return rows;
        })
        .catch((error) => {
          cache.delete(file.url);
          throw error;
        });
      cache.set(file.url, request);
    }
    return cache.get(file.url);
  }

  function uniqueRecords(rows, filePath) {
    const unique = [];
    for (const item of rows) {
      // Déduplication par URL normalisée (minuscule, sans # ni params de suivi utm_*)
      const normalizedUrlKey = item.url.toLowerCase().split("#")[0].replace(/[?&](utm_[^=&]+|fbclid|gclid|ref|source)=[^&]*/g, "").replace(/[?&]$/, "");
      if (seenIds.has(item.id)) {
        addError(`${filePath}: identifiant dupliqué « ${item.id} » ignoré.`);
        continue;
      }
      if (seenUrls.has(item.canonicalKey) || seenUrls.has(normalizedUrlKey)) {
        addError(`${filePath}: URL vidéo dupliquée ignorée (${item.url}).`);
        continue;
      }
      seenIds.add(item.id);
      seenUrls.add(item.canonicalKey);
      seenUrls.add(normalizedUrlKey);
      unique.push(item);
    }
    return unique;
  }

  async function loadNextBatch() {
    const batch = [];
    while (batch.length < VIDEO_BATCH_SIZE && fileCursor < index.files.length) {
      const file = index.files[fileCursor];
      const rows = await loadFile(file);
      while (entryCursor < rows.length && batch.length < VIDEO_BATCH_SIZE) {
        const [item] = uniqueRecords([rows[entryCursor]], file.path);
        entryCursor += 1;
        if (item) batch.push(item);
      }
      if (entryCursor >= rows.length) {
        fileCursor += 1;
        entryCursor = 0;
      }
    }
    return { videos: batch, hasMore: fileCursor < index.files.length, errors: [...errors] };
  }

  async function loadAllVideos() {
    const localIds = new Set();
    const localUrls = new Set();
    const videos = [];
    for (let fileIndex = 0; fileIndex < index.files.length; fileIndex += 1) {
      const rows = await loadFile(index.files[fileIndex]);
      for (const item of rows) {
        if (localIds.has(item.id)) {
          addError(`${index.files[fileIndex].path}: identifiant dupliqué « ${item.id} » ignoré.`);
        } else if (localUrls.has(item.canonicalKey)) {
          addError(`${index.files[fileIndex].path}: URL vidéo dupliquée ignorée (${item.url}).`);
        } else {
          localIds.add(item.id);
          localUrls.add(item.canonicalKey);
          videos.push(item);
        }
      }
    }
    return { videos, errors: [...errors] };
  }

  return {
    index,
    loadNextBatch,
    loadAllVideos,
    getLoadedFileCount: () => cache.size,
    get hasMore() { return fileCursor < index.files.length; }
  };
}
