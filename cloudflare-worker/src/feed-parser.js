/**
 * Parser RSS / Atom ultra-léger et rapide pour Cloudflare Workers.
 * Conçu pour consommer moins de 1 ms de temps CPU.
 */

export function normalizeurl(value) {
  const parsed = new URL(String(value));
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL d'article non prise en charge.");
  }
  parsed.hash = "";
  Array.from(parsed.searchParams.keys()).forEach((key) => {
    if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key)) {
      parsed.searchParams.delete(key);
    }
  });
  parsed.searchParams.sort();
  if (parsed.pathname.length > 1) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  }
  return parsed.toString();
}

export async function stableId(value) {
  const enc = new TextEncoder();
  const data = enc.encode(value);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function cleanText(value, maxLength = 5000) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function readHtmlAttribute(attributes, name) {
  const match = attributes.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? match[1] || match[2] || match[3] || "" : "";
}

export function discoverFeedUrls(html, websiteUrl) {
  const website = new URL(websiteUrl);
  const urls = [];
  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attributes = match[1];
    const rel = readHtmlAttribute(attributes, "rel").toLowerCase().split(/\s+/);
    const type = readHtmlAttribute(attributes, "type").toLowerCase();
    const href = readHtmlAttribute(attributes, "href");
    if (!rel.includes("alternate") || !/(rss|atom)\+xml/.test(type) || !href) continue;

    try {
      const candidate = new URL(href, website);
      if (!["http:", "https:"].includes(candidate.protocol) || candidate.origin !== website.origin) continue;
      if (!urls.includes(candidate.href)) urls.push(candidate.href);
    } catch {
      continue;
    }
    if (urls.length === 2) break;
  }
  return urls;
}

function extractTag(xml, tagName) {
  const regex = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, "i");
  const match = xml.match(regex);
  if (!match) return "";
  let val = match[1];
  const cdata = val.match(/<!\[CDATA\[([\s\S]*?)\]\]>/i);
  return cdata ? cdata[1] : val;
}

function extractAttribute(xml, tagName, attrName) {
  const regex = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}[^>]*?\\b${attrName}=["']([^"']+)["'][^>]*>`, "i");
  const match = xml.match(regex);
  return match ? match[1] : "";
}

export async function parseRssFeed(xmlText, source) {
  const items = [];
  const itemMatches = xmlText.matchAll(/<(?:item|entry)(?:[\s\S]*?)<\/(?:item|entry)>/gi);

  for (const match of itemMatches) {
    if (items.length >= 50) break;
    const block = match[0];

    const title = cleanText(extractTag(block, "title"), 220);
    let link = extractTag(block, "link") || extractAttribute(block, "link", "href");
    const guid = extractTag(block, "guid") || extractTag(block, "id") || link;
    const description = cleanText(extractTag(block, "description") || extractTag(block, "summary") || extractTag(block, "content"), 5000);
    const pubDateStr = extractTag(block, "pubDate") || extractTag(block, "published") || extractTag(block, "updated") || extractTag(block, "date");

    const enclosure = extractAttribute(block, "enclosure", "url");
    const mediaContent = extractAttribute(block, "content", "url");
    const image = enclosure || mediaContent || "";

    if (!title || (!link && !guid)) continue;
    const rawUrl = (link || guid).trim();

    let normalizedUrl;
    try {
      normalizedUrl = normalizeurl(rawUrl);
    } catch {
      continue;
    }

    const id = await stableId(normalizedUrl);
    const dateObj = pubDateStr ? new Date(pubDateStr) : null;
    const validDate = dateObj && !isNaN(dateObj.getTime()) ? dateObj : null;
    if (!validDate || validDate.getTime() > Date.now()) continue;

    items.push({
      id,
      title,
      description,
      content: description,
      image,
      sourceId: (await stableId(normalizeurl(source.url))).slice(0, 40),
      sourceName: source.name,
      sourceUrl: source.website || source.url,
      originalUrl: normalizedUrl,
      link: normalizedUrl,
      sourceArticleId: cleanText(guid || normalizedUrl, 500),
      category: source.category,
      language: source.language,
      topics: [],
      verificationStatus: "pending",
      isActive: true,
      promotionCount: 0,
      lastPromotedAt: null,
      lastPromotedCycle: null,
      featuredAt: null,
      featuredCycleId: null,
      featuredRank: null,
      publishedAt: validDate.toISOString(),
      collectedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...(source.city ? { publisherCity: source.city } : {}),
      ...(source.region ? { publisherRegion: source.region } : {}),
      ...(source.country ? { publisherCountry: source.country } : {}),
      ...(source.countryCode ? { publisherCountryCode: source.countryCode } : {})
    });
  }

  return items;
}
