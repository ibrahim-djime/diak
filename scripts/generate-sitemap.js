const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const siteUrl = "https://ibrahim-djime.github.io/diak/";
// Keep this allowlist deliberate so private interfaces never enter the sitemap.
const publicPages = [
  "index.html",
  "download/Ibra.html",
  "bourses/bourses.html",
  "about/page5.html",
  "art/Page7.html",
  "legal/privacy-policy.html",
  "legal/terms-of-service.html",
];

function getAttribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return match ? match[2] : "";
}

function getLastModified(file) {
  const dirty = execFileSync("git", ["status", "--porcelain", "--", file], {
    cwd: root,
    encoding: "utf8",
  }).trim();

  if (dirty) {
    return null;
  }

  const committedAt = execFileSync(
    "git",
    ["log", "-1", "--format=%cI", "--", file],
    { cwd: root, encoding: "utf8" },
  ).trim();

  if (!committedAt) {
    throw new Error(`No Git commit date found for ${file}`);
  }

  return new Date(committedAt).toISOString();
}

function getPageurl(file) {
  return file === "index.html" ? siteUrl : new URL(file, siteUrl).href;
}

const entries = [];

for (const file of publicPages) {
  const filePath = path.join(root, file);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Public page does not exist: ${file}`);
  }

  const html = fs.readFileSync(filePath, "utf8");
  const descriptionTag = (html.match(/<meta\b[^>]*name=["']description["'][^>]*>/i) || [])[0];
  if (!descriptionTag || !getAttribute(descriptionTag, "content").trim()) {
    throw new Error(`Missing meta description: ${file}`);
  }

  const robotsTag = (html.match(/<meta\b[^>]*name=["']robots["'][^>]*>/i) || [])[0];
  if (robotsTag && /\bnoindex\b/i.test(getAttribute(robotsTag, "content"))) {
    console.log(`Skipped noindex page: ${file}`);
    continue;
  }

  const canonicalTag = (html.match(/<link\b[^>]*rel=["']canonical["'][^>]*>/i) || [])[0];
  if (!canonicalTag || getAttribute(canonicalTag, "href") !== getPageurl(file)) {
    throw new Error(`Canonical URL must match sitemap URL: ${file}`);
  }

  const lastModified = getLastModified(file);
  entries.push(
    `  <url>\n    <loc>${getPageurl(file)}</loc>\n${lastModified ? `    <lastmod>${lastModified}</lastmod>\n` : ""}  </url>`,
  );
}

const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...entries,
  "</urlset>",
  "",
].join("\n");

fs.writeFileSync(path.join(root, "sitemap.xml"), sitemap, "utf8");
console.log(`Generated sitemap.xml with ${entries.length} public URLs.`);
