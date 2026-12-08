"use strict";

const crypto = require("node:crypto");

const FUTURE_DATE_TOLERANCE_MS = 5 * 60 * 1000;

function stableId(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function stablePublisherId(value) {
  const name = String(value || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return name ? `pub_${stableId(name).slice(0, 20)}` : "";
}

function normalizeUrl(value) {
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
  if (parsed.pathname.length > 1) parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed.toString();
}

function parsePublicationDate(value, now = Date.now(), futureToleranceMs = FUTURE_DATE_TOLERANCE_MS) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) &&
    parsed.getTime() <= now + futureToleranceMs ? parsed : null;
}

function articleRejectionReason(item, now = Date.now(), futureToleranceMs = FUTURE_DATE_TOLERANCE_MS) {
  const title = String(item && item.title || "")
    .replace(/<[^>]*>/g, " ")
    .trim();
  if (!title) return "missing_title";

  const originalUrl = String(item && (item.link || item.guid) || "").trim();
  if (!originalUrl) return "missing_url";

  const dateValue = item && (item.isoDate || item.pubDate);
  if (!dateValue) return "missing_publication_date";
  const date = new Date(dateValue);
  if (!Number.isFinite(date.getTime())) return "invalid_publication_date";
  if (date.getTime() > now + futureToleranceMs) return "future_publication_date";

  try {
    normalizeUrl(originalUrl);
  } catch {
    return "invalid_article_url";
  }
  return "";
}

function articleCategory(item, fallback = "Actualités") {
  const normalize = (value) => String(value || "")
    .replace(/<[^>]*>/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const text = normalize([
    ...(Array.isArray(item.categories) ? item.categories : []),
    item.title,
    item.contentSnippet,
    item.description,
    item.contentEncoded,
    item.content
  ].join(" "));
  const categories = [
    ["Éducation", /\b(education|scolaire|ecole|universite|enseignement|enseignant|formation)\b/],
    ["Économie", /\b(economie|finance|emploi|commerce|croissance|inflation|industrie|agriculture)\b/],
    ["Technologie", /\b(technologie|numerique|digital|cyber|internet|intelligence artificielle|telecom|startup)\b/],
    ["Santé", /\b(sante|medical|hopital|epidemie|vaccin|maladie|soins)\b/],
    ["Sports", /\b(sport|football|basket|athlet|championnat|match|joueur)\b/],
    ["Politique", /\b(politique|president|election|gouvernement|parlement|ministere|diplomat\w*)\b/]
  ];
  const match = categories.find(([, pattern]) => pattern.test(text));
  return match ? match[0] : fallback || "Actualités";
}

function articleEventLocation(item) {
  const value = item.eventLocation || item.location || item.dcCoverage ||
    item.geoFeatureName || item.geoPoint;
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

const EVENT_PLACE_ALIASES = [
  ["mali", "ML", "Bamako", "Ségou", "Mopti", "Gao", "Kayes", "Kidal", "Tombouctou", "Timbuktu"],
  ["burkina faso", "BF", "Ouagadougou", "Bobo-Dioulasso", "Koudougou"],
  ["bénin", "BJ", "Cotonou", "Porto-Novo", "Parakou"],
  ["côte d’ivoire", "ci", "Abidjan", "Yamoussoukro", "Bouaké", "San-Pédro"],
  ["cote d'ivoire", "ci", "Abidjan", "Yamoussoukro", "Bouaké", "San-Pédro"],
  ["senegal", "SN", "Dakar", "Thiès", "Saint-Louis", "Ziguinchor"],
  ["sénégal", "SN", "Dakar", "Thiès", "Saint-Louis", "Ziguinchor"],
  ["niger", "NE", "Niamey", "Zinder", "Maradi", "Agadez"],
  ["togo", "TG", "Lomé", "Lome", "Sokodé", "Kara"],
  ["guinee", "GN", "Conakry", "Kindia", "N'Zérékoré"],
  ["guinée", "GN", "Conakry", "Kindia", "N'Zérékoré"],
  ["ghana", "GH", "Accra", "Kumasi", "Tamale"],
  ["nigeria", "NG", "Abuja", "Lagos", "Kano", "Port Harcourt"],
  ["liberia", "LR", "Monrovia"],
  ["sierra leone", "SL", "Freetown"],
  ["gambie", "GM", "Banjul"],
  ["mauritanie", "MR", "Nouakchott", "Nouadhibou"],
  ["maroc", "MA", "Rabat", "Casablanca", "Marrakech"],
  ["algérie", "DZ", "Alger", "Oran", "Constantine"],
  ["tunisie", "TN", "Tunis", "Sfax", "Sousse"],
  ["egypt", "EG", "Egypte", "Égypte", "Cairo", "Le Caire", "Alexandrie"],
  ["cameroon", "CM", "Cameroun", "Yaoundé", "Douala"],
  ["rdc", "CD", "République démocratique du Congo", "Kinshasa", "Lubumbashi", "Goma"],
  ["congo", "CG", "Brazzaville", "Pointe-Noire"],
  ["gabon", "GA", "Libreville"],
  ["tchad", "TD", "N'Djamena", "Ndjamena"],
  ["kenya", "KE", "Nairobi", "Mombasa"],
  ["ethiopie", "ET", "Ethiopie", "Éthiopie", "Addis-Abeba", "Addis Abeba"],
  ["rwanda", "RW", "Kigali"],
  ["tanzanie", "TZ", "Dodoma", "Dar es Salaam"],
  ["ouganda", "UG", "Kampala"],
  ["south africa", "ZA", "Afrique du Sud", "Pretoria", "Johannesbourg", "Johannesburg", "Cape Town", "Le Cap"],
  ["france", "FR", "Paris", "Marseille", "Lyon"],
  ["etats-unis", "US", "United States", "États-Unis", "Washington", "New York"],
  ["chine", "CN", "China", "Beijing", "Pékin", "Shanghai"]
];

function normalizePlaceText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function extractEventLocation(item) {
  const explicit = articleEventLocation(item);
  const explicitCountry = String(item.eventCountry || "").trim();
  const explicitRegion = String(item.eventRegion || "").trim();
  const explicitCity = String(item.eventCity || "").trim();
  const explicitCountryCode = String(item.eventCountryCode || "").trim().toUpperCase();
  if (explicitCountry || explicitRegion || explicitCity || explicitCountryCode) {
    return {
      eventLocation: explicitCity || explicitRegion || explicitCountry || explicit,
      country: explicitCountry,
      region: explicitRegion,
      city: explicitCity,
      countryCode: explicitCountryCode,
      confidence: explicit ? "explicit" : "structured"
    };
  }
  if (explicit) {
    return { eventLocation: explicit, country: "", region: "", city: "", countryCode: "", confidence: "explicit_unresolved" };
  }
  const text = normalizePlaceText([
    item.title,
    item.contentSnippet,
    item.description,
    item.contentEncoded,
    item.content,
    ...(Array.isArray(item.categories) ? item.categories : [])
  ].join(" "));
  if (!text) return null;
  for (const alias of EVENT_PLACE_ALIASES) {
    const countryName = normalizePlaceText(alias[0]);
    if (new RegExp(`(?:^|[^a-z])${countryName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z])`, "i").test(text)) {
      return {
        eventLocation: alias[0],
        country: alias[0],
        region: "",
        city: "",
        countryCode: alias[1],
        confidence: "title-summary-category"
      };
    }
    for (let index = 2; index < alias.length; index += 1) {
      const place = normalizePlaceText(alias[index]);
      const escaped = place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!new RegExp(`(?:^|[^a-z])${escaped}(?:$|[^a-z])`, "i").test(text)) continue;
      const country = alias[0];
      const countryCode = alias[1];
      const city = index >= 2 ? alias[index] : "";
      return {
        eventLocation: city || country,
        country,
        region: "",
        city,
        countryCode,
        confidence: "title-summary-category"
      };
    }
  }
  return null;
}

function articleImage(item) {
  const mediaUrl = (media) => {
    const candidate = Array.isArray(media) ? media[0] : media;
    return candidate && typeof candidate === "object"
      ? candidate.url || candidate.$ && candidate.$.url
      : "";
  };
  const content = String(item.contentEncoded || item.content || item.description || "");
  const contentImage = content.match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const candidates = [
    item.enclosure && item.enclosure.url,
    mediaUrl(item.mediaContent),
    mediaUrl(item.mediaThumbnail),
    contentImage && (contentImage[1] || contentImage[2] || contentImage[3])
  ];

  for (const candidate of candidates) {
    try {
      const url = new URL(String(candidate || "").trim().replace(/&amp;/gi, "&"));
      if (["http:", "https:"].includes(url.protocol)) return url.href;
    } catch {
      continue;
    }
  }
  return "";
}

module.exports = {
  articleCategory,
  articleEventLocation,
  articleImage,
  articleRejectionReason,
  extractEventLocation,
  FUTURE_DATE_TOLERANCE_MS,
  normalizeUrl,
  parsePublicationDate,
  stablePublisherId,
  stableId
};
