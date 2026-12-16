import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyTemporalStatus, deduplicate, extractPublicLinks, validateAnnouncement } from "../core/collector.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const sourcesPath = path.join(root, "data", "sources.json");
const reportPath = path.join(root, "reports", "collector-report.json");
const rawDir = path.join(root, "data", "raw");
const normalizedDir = path.join(root, "data", "normalized");

await fs.mkdir(rawDir, { recursive: true });
await fs.mkdir(normalizedDir, { recursive: true });

const sources = JSON.parse(await fs.readFile(sourcesPath, "utf8"));
const report = {
  generatedAt: new Date().toISOString(),
  sourcesChecked: 0,
  sourcesUnavailable: [],
  rawItems: [],
  normalizedItems: [],
  rejectedItems: [],
  pdfLinks: []
};

for (const source of sources) {
  try {
    const response = await fetch(source.url, { headers: { "User-Agent": "Lumesys-Concours-Collector/1.0" }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const html = await response.text();
    report.sourcesChecked += 1;
    await fs.writeFile(path.join(rawDir, source.id + ".html"), html, "utf8");
    const links = extractPublicLinks(html).map((url) => new URL(url, source.url).toString());
    links.filter((url) => /\.pdf(?:[?#]|$)/i.test(url)).forEach((url) => report.pdfLinks.push({ sourceId: source.id, url }));
  } catch (error) {
    report.sourcesUnavailable.push({ id: source.id, name: source.name, reason: error.message });
  }
}

const normalized = deduplicate(report.rawItems);
for (const item of normalized) {
  const temporalStatus = classifyTemporalStatus(item.deadline);
  const validation = validateAnnouncement({ ...item, temporalStatus });
  if (validation.valid) report.normalizedItems.push(validation.item);
  else report.rejectedItems.push({ item, errors: validation.errors });
}

await fs.writeFile(normalizedDir + path.sep + "last-normalized.json", JSON.stringify(report.normalizedItems, null, 2), "utf8");
await fs.writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");

console.log(JSON.stringify({
  sourcesChecked: report.sourcesChecked,
  sourcesUnavailable: report.sourcesUnavailable.length,
  normalizedItems: report.normalizedItems.length,
  rejectedItems: report.rejectedItems.length,
  report: "concours/reports/collector-report.json"
}, null, 2));
