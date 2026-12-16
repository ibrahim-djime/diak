export function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function deduplicate(items) {
  const seen = new Map();
  for (const item of items) {
    const key = item.sourceUrl
      ? "url:" + item.sourceUrl
      : "title:" + normalizeText(item.title);
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()];
}

export function classifyTemporalStatus(deadline, today = new Date()) {
  if (!deadline) return "confirm";
  const due = new Date(deadline + "T23:59:59");
  if (Number.isNaN(due.getTime())) return "confirm";
  if (due < today) return "closed";
  const remainingDays = (due - today) / 86400000;
  return remainingDays <= 7 ? "soon" : "open";
}

export function validateAnnouncement(item) {
  const errors = [];
  if (!item.id) errors.push("missing_id");
  if (!item.title) errors.push("missing_title");
  if (!item.category) errors.push("missing_category");
  if (!item.sourceUrl) errors.push("missing_source_url");
  if (!item.validationStatus) errors.push("missing_validation_status");
  return {
    valid: errors.length === 0,
    errors,
    item: {
      ...item,
      publicationStatus: item.validationStatus === "confirmed" ? "draft" : "rejected"
    }
  };
}

export function extractPublicLinks(html) {
  if (!html) return [];
  const matches = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((match) => match[1]);
  return [...new Set(matches.filter((url) =>
    /^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url) || /\.(pdf|doc|docx)(?:[?#]|$)/i.test(url)
  ))];
}
