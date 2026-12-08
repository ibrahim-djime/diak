const PLATFORMS = new Set([
  "tiktok",
  "instagram",
  "facebook",
  "snapchat",
  "youtube",
  "vimeo",
  "dailymotion",
  "html5",
  "direct"
]);

function safeHttpUrl(value, baseUrl) {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    const url = new URL(value, baseUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function positiveNumberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function normalizePlatform(value) {
  const platform = String(value || "").trim().toLowerCase();
  if (platform === "youtube_shorts" || platform === "youtube-shorts") return "youtube";
  if (platform === "reels" || platform === "instagram_reels") return "instagram";
  if (platform === "spotlight" || platform === "snap") return "snapchat";
  if (platform === "mp4" || platform === "webm" || platform === "ogg") return "html5";
  if (PLATFORMS.has(platform)) return platform;
  return "html5";
}

function extractVideoId(platform, url, record) {
  if (typeof record.videoId === "string" && record.videoId.trim()) return record.videoId.trim();
  if (typeof record.id === "string" && record.id.trim() && !url) return record.id.trim();
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (platform === "youtube") {
      if (parsed.hostname.includes("youtu.be")) return parsed.pathname.replace("/", "").trim();
      const v = parsed.searchParams.get("v");
      if (v) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      const embedIdx = parts.indexOf("embed");
      if (embedIdx >= 0 && parts[embedIdx + 1]) return parts[embedIdx + 1];
      if (parts.length) return parts[parts.length - 1];
    }
    if (platform === "tiktok") {
      const parts = parsed.pathname.split("/").filter(Boolean);
      const videoIdx = parts.indexOf("video");
      if (videoIdx >= 0 && parts[videoIdx + 1]) return parts[videoIdx + 1];
      if (parts.length) return parts[parts.length - 1];
    }
    if (platform === "instagram") {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) return parts[1];
    }
    if (platform === "facebook") {
      return parsed.searchParams.get("v") || parsed.searchParams.get("video_id") || "";
    }
  } catch {
    // ignore
  }
  return "";
}

export function normalizeVideoRecord(record, baseUrl) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("Chaque entrée vidéo doit être un objet.");
  }

  const id = typeof record.id === "string" ? record.id.trim() : "";
  const title = typeof record.title === "string" ? record.title.trim() : "";
  if (!id || !title) {
    throw new TypeError("Chaque vidéo doit avoir un identifiant et un titre.");
  }

  const urlCandidate =
    typeof record.url === "string" ? record.url.trim() :
    typeof record.src === "string" ? record.src.trim() :
    typeof record.link === "string" ? record.link.trim() : "";

  const platform = normalizePlatform(record.platform || record.source);
  const normalizedUrl = safeHttpUrl(urlCandidate, baseUrl);

  const tags = Array.isArray(record.tags)
    ? record.tags.filter((tag) => typeof tag === "string").map((tag) => tag.trim()).filter(Boolean)
    : [];

  const thumbnail = safeHttpUrl(record.thumbnail, baseUrl) ||
    safeHttpUrl(record.poster, baseUrl) ||
    safeHttpUrl(record.cover, baseUrl);

  const creator = typeof record.creator === "string" && record.creator.trim()
    ? record.creator.trim()
    : (typeof record.author === "string" && record.author.trim() ? record.author.trim() : "Créateur inconnu");

  const creatorHandle = typeof record.creatorHandle === "string"
    ? record.creatorHandle
    : typeof record.handle === "string"
      ? record.handle
      : "";

  const status = typeof record.status === "string" && record.status.trim()
    ? record.status.trim().toLowerCase()
    : (normalizedUrl ? "active" : "inactive");

  const isActive = status === "active" || status === "ready" || status === "available";

  const videoId = extractVideoId(platform, normalizedUrl, record);

  const likes = Number(record.likes);
  const duration = positiveNumberOrNull(record.duration);

  return {
    id,
    title,
    description: typeof record.description === "string" ? record.description : "",
    creator,
    creatorHandle,
    avatar: safeHttpUrl(record.avatar, baseUrl),
    thumbnail,
    duration,
    language: typeof record.language === "string" && record.language.trim() ? record.language.trim() : "fr",
    tags,
    platform,
    url: normalizedUrl,
    videoId,
    source: typeof record.source === "string" && record.source.trim() ? record.source.trim() : platform,
    status: isActive ? "active" : "inactive",
    rawStatus: status,
    likes: Number.isFinite(likes) && likes >= 0 ? likes : 0,
    commentsCount: Number.isFinite(Number(record.commentsCount)) ? Number(record.commentsCount) : 0,
    shares: Number.isFinite(Number(record.shares)) ? Number(record.shares) : 0,
    media: {
      status: isActive ? "ready" : "failed",
      original: normalizedUrl,
      preview: null,
      poster: thumbnail,
      sourcePage: normalizedUrl,
      source: platform,
      hostingProvider: platform,
      license: "À vérifier",
      auditStatus: record.auditStatus || "unverified",
      availabilityStatus: record.availabilityStatus || "unchecked",
      availabilityCheckedAt: record.availabilityCheckedAt || null,
      format: "embed",
      mimeType: null
    }
  };
}

async function fileExistsAndLoad(url, fetcher) {
  try {
    const response = await fetcher(url, { cache: "no-cache" });
    if (!response || !response.ok) return null;
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { error: `JSON mal formé: ${url}` };
    }
    return { data, url };
  } catch (error) {
    return null;
  }
}

export async function discoverCatalogFiles(baseUrl, fetcher = globalThis.fetch) {
  const base = new URL(baseUrl);
  const files = [];
  const errors = [];
  let series = 1;
  let stopped = false;

  while (!stopped && series <= 100) {
    let index = 1;
    let foundInSeries = false;

    while (index <= 1000) {
      const name = `video${series}_${index}.json`;
      const url = new URL(name, base).href;
      const result = await fileExistsAndLoad(url, fetcher);
      if (result === null) break;
      if (result.error) {
        errors.push(result.error);
        break;
      }
      files.push({ name, url, data: result.data });
      foundInSeries = true;
      index++;
    }

    if (!foundInSeries) {
      if (series === 1) {
        stopped = true;
        break;
      }
      const nextName = `video${series + 1}_1.json`;
      const nextUrl = new URL(nextName, base).href;
      const nextResult = await fileExistsAndLoad(nextUrl, fetcher);
      if (nextResult === null || nextResult.error || nextResult.data === undefined) {
        stopped = true;
        break;
      }
      files.push({ name: nextName, url: nextUrl, data: nextResult.data });
      series++;
      let idx = 2;
      while (idx <= 1000) {
        const name = `video${series}_${idx}.json`;
        const url = new URL(name, base).href;
        const result = await fileExistsAndLoad(url, fetcher);
        if (result === null || result.error || result.data === undefined) break;
        files.push({ name, url, data: result.data });
        idx++;
      }
      series++;
      continue;
    }

    series++;
  }

  return { files, errors };
}

export async function createVideoCatalog({ baseUrl, fetcher = globalThis.fetch }) {
  const base = new URL(baseUrl);
  const { files, errors } = await discoverCatalogFiles(base.href, fetcher);

  const seenIds = new Set();
  const videos = [];
  const allErrors = [...errors];

  for (const file of files) {
    const rows = Array.isArray(file.data)
      ? file.data
      : (Array.isArray(file.data?.videos) ? file.data.videos : null);
    if (!rows) {
      allErrors.push(`${file.name}: contenu non tableau.`);
      continue;
    }
    rows.forEach((row, index) => {
      try {
        const item = normalizeVideoRecord(row, base.href);
        if (seenIds.has(item.id)) {
          allErrors.push(`${file.name}: identifiant dupliqué « ${item.id} » ignoré.`);
          return;
        }
        seenIds.add(item.id);
        videos.push(item);
      } catch (error) {
        allErrors.push(`${file.name}, entrée ${index + 1}: ${error.message}`);
      }
    });
  }

  return {
    files: files.map((f) => f.name),
    errors: allErrors,
    videos,
    hasMore: false
  };
}
