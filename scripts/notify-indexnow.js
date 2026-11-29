const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const siteUrl = "https://ibrahim-djime.github.io/diak/";
const site = new URL(siteUrl);
const endpoint = "https://api.indexnow.org/indexnow";
const keyFileName = process.env.INDEXNOW_KEY_FILE;

if (!keyFileName || path.basename(keyFileName) !== keyFileName) {
  throw new Error("INDEXNOW_KEY_FILE must name the public key file in the repository root.");
}

const keyFilePath = path.join(root, keyFileName);
if (!fs.existsSync(keyFilePath)) {
  throw new Error(`IndexNow key file does not exist: ${keyFileName}`);
}

const key = fs.readFileSync(keyFilePath, "utf8").trim();
if (!/^[A-Za-z0-9-]{8,128}$/.test(key)) {
  throw new Error("IndexNow key must contain 8-128 letters, digits, or dashes.");
}

const keyLocation = new URL(keyFileName, siteUrl).href;

function parseSitemap(xml) {
  return [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => {
    const url = new URL(match[1]);
    if (url.host !== site.host || !url.pathname.startsWith(site.pathname)) {
      throw new Error(`Sitemap URL is outside the configured site: ${url.href}`);
    }

    return {
      url: url.href,
      file: decodeURIComponent(url.pathname.slice(site.pathname.length)) || "index.html",
    };
  });
}

function readPreviousSitemap(before) {
  if (!before || /^0+$/.test(before)) {
    return [];
  }

  const xml = execFileSync("git", ["show", `${before}:sitemap.xml`], {
    cwd: root,
    encoding: "utf8",
  });
  return parseSitemap(xml);
}

function getChangedFiles() {
  const before = process.env.GITHUB_EVENT_BEFORE;
  const sha = process.env.GITHUB_SHA;
  if (!before || !sha || /^0+$/.test(before)) {
    return { before, files: [] };
  }

  const output = execFileSync(
    "git",
    ["diff", "--name-status", "--find-renames", `${before}..${sha}`, "--", "*.html", "**/*.html", "scripts/generate-sitemap.js"],
    { cwd: root, encoding: "utf8" },
  ).trim();
  const files = [];

  for (const line of output ? output.split(/\r?\n/) : []) {
    const [, ...paths] = line.split("\t");
    files.push(...paths);
  }

  return { before, files };
}

function getChangedUrls(previousPages, currentPages, changedFiles) {
  const previousByFile = new Map(previousPages.map((page) => [page.file, page.url]));
  const currentByFile = new Map(currentPages.map((page) => [page.file, page.url]));
  const urls = new Set();

  for (const file of changedFiles) {
    if (!file.toLowerCase().endsWith(".html")) {
      continue;
    }

    const currentUrl = currentByFile.get(file);
    const previousUrl = previousByFile.get(file);
    if (currentUrl) urls.add(currentUrl);
    if (previousUrl && previousUrl !== currentUrl) urls.add(previousUrl);
  }

  for (const page of previousPages) {
    if (!currentByFile.has(page.file)) urls.add(page.url);
  }

  for (const page of currentPages) {
    if (!previousByFile.has(page.file)) urls.add(page.url);
  }

  return [...urls];
}

async function main() {
  const currentSitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
  const currentPages = parseSitemap(currentSitemap);
  const eventName = process.env.GITHUB_EVENT_NAME;
  let urlList;

  if (eventName === "workflow_dispatch") {
    urlList = currentPages.map((page) => page.url);
  } else if (eventName === "push") {
    const { before, files } = getChangedFiles();
    urlList = getChangedUrls(readPreviousSitemap(before), currentPages, files);
  } else {
    throw new Error(`Unsupported GitHub event for IndexNow: ${eventName || "(unset)"}`);
  }

  if (urlList.length === 0) {
    console.log("No public URL changes to submit.");
    return;
  }

  const payload = {
    host: site.host,
    key,
    keyLocation,
    urlList,
  };

  if (process.argv.includes("--dry-run")) {
    console.log(JSON.stringify({
      endpoint,
      host: payload.host,
      keyLocation: payload.keyLocation,
      urlList: payload.urlList,
    }, null, 2));
    return;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });

  if (response.status !== 200 && response.status !== 202) {
    const details = (await response.text()).slice(0, 1000);
    throw new Error(`IndexNow returned HTTP ${response.status}: ${details}`);
  }

  console.log(`IndexNow received ${urlList.length} URL(s) (HTTP ${response.status}).`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
